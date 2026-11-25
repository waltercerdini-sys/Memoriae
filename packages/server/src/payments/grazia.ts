import { and, eq, inArray, isNull, max } from 'drizzle-orm';
import type { Database } from '../db/client';
import { activationCases, auditLog, cards, checkinSchedules, itemFiles, items, passkeyCredentials, persons, subscriptions, users, vaults } from '../db/schema';
import type { Mailer } from '../mail/mailer';
import type { BlobStore } from '../storage/blobs';
import type { KeyCustody } from '../storage/custody';
import { contenutoCassaforte, GRACE_DAYS, planStatus, scadenze } from './subscriptions';

const DAY = 24 * 3600 * 1000;
/** Avvisi all'intestatario durante la grazia: giorno 0, 30, 60 e 85 dopo la scadenza. */
export const GIORNI_AVVISI = [0, 30, 60, 85] as const;
/** Le persone di fiducia vengono avvisate se l'intestatario non entra da tanti giorni dopo la scadenza. */
export const GIORNI_AVVISO_FIDUCIA = 60;
/** Preavviso dello svuotamento. */
export const GIORNI_PREAVVISO_SVUOTAMENTO = 30;

export interface GraziaContext {
  db: Database;
  mailer: Mailer;
  appOrigin: string;
  /** Per svuotare le cassaforti scadute (assente: si mandano solo gli avvisi). */
  pulizia?: { blobs: BlobStore; custody: KeyCustody };
}

export interface GraziaReport {
  avvisi: number;
  avvisiFiducia: number;
  preavvisi: number;
  svuotate: number;
}

const data = (d: Date) => d.toLocaleDateString('it-CH');
const nome1 = (n: string) => n.split(' ')[0];

/** Quale avviso all'intestatario tocca oggi (1 = giorno 0, … 4 = giorno 85). */
export function avvisoDovuto(giorni: number): number {
  let n = 0;
  GIORNI_AVVISI.forEach((g, i) => {
    if (giorni >= g) n = i + 1;
  });
  return n;
}

async function fiduciariDi(db: Database, vaultId: string) {
  return db
    .select({ nome: persons.name, email: users.email })
    .from(persons)
    .innerJoin(users, eq(users.id, persons.userId))
    .where(and(eq(persons.vaultId, vaultId), eq(persons.inviteStatus, 'accettato'), inArray(persons.role, ['fiduciario', 'fiduciario-destinatario'])));
}

/** Lavoro periodico: avvisi durante i 90 giorni di grazia, preavviso e svuotamento dopo 12 mesi. */
export async function graziaJob(ctx: GraziaContext, now: Date): Promise<GraziaReport> {
  const { db, mailer, appOrigin } = ctx;
  const report: GraziaReport = { avvisi: 0, avvisiFiducia: 0, preavvisi: 0, svuotate: 0 };
  const rows = await db
    .select({ s: subscriptions, u: users, vaultId: vaults.id })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .innerJoin(vaults, eq(vaults.ownerId, users.id))
    .where(isNull(subscriptions.vaultDeletedAt));

  for (const { s, u, vaultId } of rows) {
    if (now.getTime() < s.trialEndsAt.getTime()) continue;
    const st = await planStatus(db, { id: u.id, email: u.email }, now);
    if (st.stato !== 'grazia' && st.stato !== 'scaduto') continue;
    const c = await contenutoCassaforte(db, u.id);
    // Cassaforte vuota (chi ha solo accettato un invito, chi non ha mai iniziato): niente avvisi.
    if (!c.voci && !c.persone && !c.lettere) continue;
    const { fine, grazia, svuotamento } = scadenze(s);
    const giorni = Math.floor((now.getTime() - fine.getTime()) / DAY);
    const eraProva = !s.paidUntil || s.paidUntil.getTime() <= s.trialEndsAt.getTime();

    // 1. Avvisi all'intestatario durante la grazia (uno alla volta, senza recuperare quelli persi).
    if (st.stato === 'grazia') {
      const dovuto = avvisoDovuto(giorni);
      if (dovuto > s.graceNotices) {
        const primo = dovuto === 1;
        await mailer.send({
          to: u.email,
          subject: primo
            ? eraProva
              ? 'MEMORIAE – la prova gratuita è finita'
              : 'MEMORIAE – il tuo abbonamento è scaduto'
            : `MEMORIAE – la protezione della tua cassaforte resta attiva fino al ${data(grazia)}`,
          text:
            `Ciao ${nome1(u.name)},\n` +
            (primo
              ? `${eraProva ? 'la prova gratuita è finita' : `il tuo abbonamento è scaduto il ${data(fine)}`}. La tua cassaforte resta com'è: puoi leggerla, ma per aggiungere o modificare serve un piano.\n`
              : `ti ricordiamo che il tuo piano MEMORIAE è scaduto il ${data(fine)}.\n`) +
            `La protezione resta attiva fino al ${data(grazia)}: Carta, controlli e persone di fiducia funzionano come sempre.\n` +
            `Dopo quella data le tue persone di fiducia non potranno più chiedere l'apertura.\n\n` +
            `Per continuare scegli un piano: ${appOrigin}`,
        });
        await db.update(subscriptions).set({ graceNotices: dovuto, updatedAt: now }).where(eq(subscriptions.userId, u.id));
        await db.insert(auditLog).values({ actor: 'sistema', action: 'avviso-scadenza', vaultId, details: { numero: dovuto } });
        report.avvisi++;
      }

      // 2. Persone di fiducia: solo se l'intestatario non è più entrato dopo la scadenza, da 60 giorni.
      if (giorni >= GIORNI_AVVISO_FIDUCIA && !s.graceFiduciariesNoticeAt) {
        const [ultimo] = await db.select({ t: max(passkeyCredentials.lastUsedAt) }).from(passkeyCredentials).where(eq(passkeyCredentials.userId, u.id));
        const entratoDopo = !!ultimo?.t && new Date(ultimo.t).getTime() > fine.getTime();
        if (!entratoDopo) {
          const fid = await fiduciariDi(db, vaultId);
          for (const f of fid) {
            await mailer.send({
              to: f.email,
              subject: `MEMORIAE – la protezione di ${u.name} scade il ${data(grazia)}`,
              text:
                `Ciao ${nome1(f.nome)},\nsei una persona di fiducia di ${u.name} su MEMORIAE.\n` +
                `Il suo piano è scaduto e ${nome1(u.name)} non entra nella cassaforte da tempo. La protezione resta attiva fino al ${data(grazia)}.\n\n` +
                `Se ${nome1(u.name)} non può più occuparsene, puoi chiedere l'apertura oppure rinnovare tu l'abbonamento, senza vedere il contenuto della cassaforte: ${appOrigin}/?rinnova=${vaultId}\n\n` +
                `Se invece sta bene, forse è solo una dimenticanza: prova a sentirla.`,
            });
          }
          await db.update(subscriptions).set({ graceFiduciariesNoticeAt: now, updatedAt: now }).where(eq(subscriptions.userId, u.id));
          await db.insert(auditLog).values({ actor: 'sistema', action: 'avviso-scadenza-fiducia', vaultId, details: { fiduciari: fid.length } });
          report.avvisiFiducia += fid.length;
        }
      }
      continue;
    }

    // 3. Dopo la grazia: preavviso 30 giorni prima dello svuotamento, poi lo svuotamento.
    const preavviso = new Date(svuotamento.getTime() - GIORNI_PREAVVISO_SVUOTAMENTO * DAY);
    if (now.getTime() >= preavviso.getTime() && !s.deletionNoticeAt) {
      const quando = new Date(Math.max(svuotamento.getTime(), now.getTime() + GIORNI_PREAVVISO_SVUOTAMENTO * DAY));
      const testo = (a: string) =>
        `Ciao ${nome1(a)},\nil piano MEMORIAE di ${u.name} è scaduto il ${data(fine)} e non è stato rinnovato.\n` +
        `Il ${data(quando)} il contenuto della cassaforte verrà cancellato definitivamente, come previsto dalle condizioni d'uso.\n\n`;
      await mailer.send({
        to: u.email,
        subject: `MEMORIAE – la tua cassaforte verrà cancellata il ${data(quando)}`,
        text: testo(u.name).replace(`di ${u.name} è scaduto`, 'è scaduto') + `Per tenerla basta scegliere un piano prima di quella data: ${appOrigin}`,
      });
      for (const f of await fiduciariDi(db, vaultId)) {
        await mailer.send({
          to: f.email,
          subject: `MEMORIAE – la cassaforte di ${u.name} verrà cancellata il ${data(quando)}`,
          text: testo(f.nome) + `Se serve, puoi rinnovare tu l'abbonamento prima di quella data: ${appOrigin}/?rinnova=${vaultId}`,
        });
      }
      await db.update(subscriptions).set({ deletionNoticeAt: now, updatedAt: now }).where(eq(subscriptions.userId, u.id));
      await db.insert(auditLog).values({ actor: 'sistema', action: 'preavviso-svuotamento', vaultId, details: { il: quando.toISOString() } });
      report.preavvisi++;
      continue;
    }
    if (
      ctx.pulizia &&
      s.deletionNoticeAt &&
      now.getTime() >= svuotamento.getTime() &&
      now.getTime() - s.deletionNoticeAt.getTime() >= (GIORNI_PREAVVISO_SVUOTAMENTO - 1) * DAY
    ) {
      if (await svuotaCassaforte(db, ctx.pulizia, vaultId)) {
        await db.update(subscriptions).set({ vaultDeletedAt: now, updatedAt: now }).where(eq(subscriptions.userId, u.id));
        report.svuotate++;
      }
    }
  }
  return report;
}

/**
 * Svuota una cassaforte scaduta: voci, file, lettere, persone e segreti di rilascio.
 * Restano l'account e la chiave della cassaforte, perché servono a chi è persona di fiducia
 * o destinatario di qualcun altro. Non si tocca una cassaforte con un'apertura in corso o già fatta.
 */
export async function svuotaCassaforte(db: Database, p: { blobs: BlobStore; custody: KeyCustody }, vaultId: string): Promise<boolean> {
  const casi = await db.select({ id: activationCases.id }).from(activationCases).where(eq(activationCases.vaultId, vaultId)).limit(1);
  if (casi.length) {
    await db.insert(auditLog).values({ actor: 'sistema', action: 'svuotamento-rimandato', vaultId, details: { motivo: 'aperture registrate: decide l\'operatore' } });
    return false;
  }
  const [v] = await db.select().from(vaults).where(eq(vaults.id, vaultId));
  if (!v) return false;
  for (const f of await db.select({ k: itemFiles.blobKey }).from(itemFiles).where(eq(itemFiles.vaultId, vaultId))) await p.blobs.delete(f.k);
  for (const i of await db.select({ k: items.blobKey }).from(items).where(eq(items.vaultId, vaultId))) if (i.k) await p.blobs.delete(i.k);
  for (const r of [v.kmsRefDecesso, v.kmsRefEmergenza, v.kmsRefSocialRecovery]) if (r) await p.custody.destroy(r);
  await db.transaction(async (tx) => {
    await tx.delete(items).where(eq(items.vaultId, vaultId));
    await tx.delete(persons).where(eq(persons.vaultId, vaultId));
    await tx.delete(checkinSchedules).where(eq(checkinSchedules.vaultId, vaultId));
    await tx.update(cards).set({ status: 'disattivata' }).where(eq(cards.vaultId, vaultId));
    await tx
      .update(vaults)
      .set({ releaseOwnerCopy: null, kmsRefDecesso: null, kmsRefEmergenza: null, kmsRefSocialRecovery: null, socialRecoveryThreshold: null, updatedAt: new Date() })
      .where(eq(vaults.id, vaultId));
  });
  await db.insert(auditLog).values({ actor: 'sistema', action: 'cassaforte-svuotata', vaultId, details: { dopoGiorni: GRACE_DAYS } });
  return true;
}
