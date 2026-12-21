import { and, eq, inArray } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import type { Database } from '../db/client';
import { auditLog, checkinSchedules, persons, users, vaults } from '../db/schema';
import { evaluateCheckin, recordReminderSent } from '../domain/checkin';
import type { Mailer } from '../mail/mailer';
import { checkinTokenHash } from '../routes/checkin';
import { protezioneAttiva, trialReminders } from '../payments/subscriptions';
import { graziaJob } from '../payments/grazia';
import { oraSvizzera, riepilogoOperatori } from '../payments/andamento';
import { aiutoAvvio } from '../domain/avvio';
import type { BlobStore } from '../storage/blobs';
import type { KeyCustody } from '../storage/custody';
import { notifyDueLetters } from './lettere';
import { memoriesReminders } from './ricordi';
import { checkProviderSources, type FetchPage } from './catalogo';
import { releaseDueCases } from './release';

/**
 * Lavori periodici: promemoria «sono qui», avviso ai fiduciari, rilasci a fine attesa.
 * Nessun lavoro periodico apre da solo una cassaforte: il controllo mancato si limita ad avvisare.
 */
export interface JobContext {
  db: Database;
  mailer: Mailer;
  appOrigin: string;
  /** Controllo periodico delle pagine ufficiali del catalogo (assente nei test). */
  catalogo?: { fetchPage: FetchPage; operatori: string[] };
  /** Per svuotare le cassaforti scadute da oltre 12 mesi (assente nei test: solo avvisi). */
  pulizia?: { blobs: BlobStore; custody: KeyCustody };
  /** Ricevono ogni mattina il riepilogo dell'andamento (assente nei test). */
  operatori?: string[];
}

export interface JobReport {
  promemoria: number;
  avvisiFiduciari: number;
  rilasci: number;
  avvisiPiano: number;
  lettere: number;
  catalogo: number;
  ricordi: number;
  scadenze: number;
  riepilogo: number;
  aiutoAvvio: number;
}

export async function runJobs(ctx: JobContext, now = new Date()): Promise<JobReport> {
  const report: JobReport = { promemoria: 0, avvisiFiduciari: 0, rilasci: 0, avvisiPiano: 0, lettere: 0, catalogo: 0, ricordi: 0, scadenze: 0, riepilogo: 0, aiutoAvvio: 0 };
  const { db, mailer, appOrigin } = ctx;

  const rows = await db
    .select({ s: checkinSchedules, owner: users })
    .from(checkinSchedules)
    .innerJoin(vaults, eq(vaults.id, checkinSchedules.vaultId))
    .innerJoin(users, eq(users.id, vaults.ownerId));

  for (const { s, owner } of rows) {
    const stato = evaluateCheckin(s, now);
    if (stato.state === 'promemoria-da-inviare') {
      const token = randomBytes(32).toString('base64url');
      const next = recordReminderSent(s, now);
      await db
        .update(checkinSchedules)
        .set({ remindersSent: next.remindersSent, lastReminderAt: next.lastReminderAt, checkinTokenHash: checkinTokenHash(token) })
        .where(eq(checkinSchedules.vaultId, s.vaultId));
      await mailer.send({
        to: owner.email,
        subject: `MEMORIAE – tutto bene? (promemoria ${stato.reminderNumber} di ${s.maxReminders})`,
        text:
          `Ciao ${owner.name.split(' ')[0]},\nè il momento del controllo periodico. Se stai bene, premi qui:\n${appOrigin}/?sonoqui=${token}\n\n` +
          `Se non rispondi a ${s.maxReminders} promemoria, avviseremo le tue persone di fiducia. Nessuno potrà aprire la tua cassaforte senza una verifica.`,
      });
      await db.insert(auditLog).values({ actor: 'sistema', action: 'promemoria-inviato', vaultId: s.vaultId, details: { numero: stato.reminderNumber } });
      report.promemoria++;
    } else if (stato.state === 'mancato' && !s.missedNotifiedAt && (await protezioneAttiva(db, s.vaultId, now)).attiva) {
      const fiduciari = await db
        .select({ nome: persons.name, email: users.email })
        .from(persons)
        .innerJoin(users, eq(users.id, persons.userId))
        .where(and(eq(persons.vaultId, s.vaultId), eq(persons.inviteStatus, 'accettato'), inArray(persons.role, ['fiduciario', 'fiduciario-destinatario'])));
      for (const f of fiduciari) {
        await mailer.send({
          to: f.email,
          subject: `MEMORIAE – ${owner.name} non risponde ai controlli`,
          text:
            `Ciao ${f.nome.split(' ')[0]},\n${owner.name} non ha risposto agli ultimi controlli periodici.\n` +
            `Può essere una dimenticanza: prova prima a contattarla.\n` +
            `Se sai che le è successo qualcosa, puoi chiedere l'apertura dall'app: ${appOrigin}\n` +
            `Ogni richiesta viene verificata da una persona e ${owner.name.split(' ')[0]} potrà sempre bloccarla.`,
        });
      }
      await db.update(checkinSchedules).set({ missedNotifiedAt: now }).where(eq(checkinSchedules.vaultId, s.vaultId));
      await db.insert(auditLog).values({ actor: 'sistema', action: 'controllo-mancato', vaultId: s.vaultId, details: { fiduciariAvvisati: fiduciari.length } });
      report.avvisiFiduciari += fiduciari.length;
    }
  }

  report.rilasci = await releaseDueCases(ctx, now);
  report.avvisiPiano = await trialReminders(db, mailer, appOrigin, now);
  const g = await graziaJob({ db, mailer, appOrigin, ...(ctx.pulizia ? { pulizia: ctx.pulizia } : {}) }, now);
  report.scadenze = g.avvisi + g.avvisiFiducia + g.preavvisi + g.svuotate;
  report.lettere = await notifyDueLetters(ctx, now);
  report.ricordi = await memoriesReminders(db, mailer, appOrigin, now);
  // Il messaggio di aiuto parte solo di giorno, ora svizzera.
  const ora = oraSvizzera(now).ora;
  if (ora >= 9 && ora < 19) report.aiutoAvvio = await aiutoAvvio(db, mailer, appOrigin, now);
  if (ctx.catalogo) report.catalogo = await checkProviderSources({ db, mailer, appOrigin, ...ctx.catalogo }, now);
  if (ctx.operatori?.length) report.riepilogo = await riepilogoOperatori({ db, mailer, appOrigin, operatori: ctx.operatori }, now);
  return report;
}

/** Avvia i lavori periodici nel processo del server (sviluppo e prime installazioni). */
export function startScheduler(ctx: JobContext, intervalMs: number, log: (msg: string) => void): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runJobs(ctx);
      if (r.promemoria || r.avvisiFiduciari || r.rilasci || r.avvisiPiano || r.lettere || r.catalogo || r.ricordi || r.riepilogo || r.aiutoAvvio) log(`Lavori periodici: ${JSON.stringify(r)}`);
    } catch (e) {
      log(`Errore nei lavori periodici: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(tick, intervalMs);
  return () => clearInterval(timer);
}
