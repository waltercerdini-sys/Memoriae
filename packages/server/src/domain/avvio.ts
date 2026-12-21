import { and, count, eq, gte, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { items, passkeyCredentials, persons, startEvents, users, vaults } from '../db/schema';
import type { Mailer } from '../mail/mailer';
import { guidaInizia } from '../payments/regali';

/**
 * L'avvio: come arrivano le persone dalla prima schermata alla cassaforte creata.
 * I passi sono contati in forma anonima (giorno, passo, tipo di dispositivo); chi è rimasto a metà
 * lo sappiamo invece dai dati che il server ha già (nome ed e-mail lasciati al primo passo).
 */
const DAY = 24 * 3600 * 1000;

export const PASSI = ['benvenuto', 'modulo', 'passkey', 'errore', 'creata'] as const;
export type Passo = (typeof PASSI)[number];
export const DISPOSITIVI = ['iphone', 'ipad', 'android', 'mac-safari', 'mac-chrome', 'mac-altro', 'windows', 'altro'] as const;
export type Dispositivo = (typeof DISPOSITIVI)[number];

export type FaseAvvio = 'passkey' | 'cassaforte' | 'vuota';

export interface RimastoAMeta {
  nome: string;
  email: string;
  iscrittoIl: Date;
  /** passkey: non l'ha creata; cassaforte: passkey sì, cassaforte no; vuota: cassaforte senza voci né persone. */
  fase: FaseAvvio;
  aiutoInviato: boolean;
}

export interface StatoAvvio {
  giorni: number;
  /** Conteggi per dispositivo negli ultimi giorni (solo dispositivi con almeno un passo). */
  perDispositivo: { dispositivo: Dispositivo; passi: Record<Passo, number> }[];
  totali: Record<Passo, number>;
  /** Iscritti negli ultimi 30 giorni che non hanno finito, i più recenti prima. */
  aMeta: RimastoAMeta[];
}

function giornoSvizzero(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export async function registraPasso(db: Database, passo: Passo, dispositivo: Dispositivo, now = new Date()): Promise<void> {
  await db
    .insert(startEvents)
    .values({ day: giornoSvizzero(now), step: passo, device: dispositivo, n: 1 })
    .onConflictDoUpdate({ target: [startEvents.day, startEvents.step, startEvents.device], set: { n: sql`${startEvents.n} + 1` } });
}

const vuoti = (): Record<Passo, number> => ({ benvenuto: 0, modulo: 0, passkey: 0, errore: 0, creata: 0 });

/** In che fase si è fermato ogni utente (null = ha finito, oppure è solo una persona di fiducia). */
async function fasi(db: Database, da: Date, a: Date) {
  const iscritti = await db
    .select({ id: users.id, nome: users.name, email: users.email, il: users.createdAt, aiuto: users.startHelpSentAt })
    .from(users)
    .where(and(gte(users.createdAt, da), lte(users.createdAt, a)));
  if (!iscritti.length) return [];
  const conPasskey = new Set((await db.selectDistinct({ id: passkeyCredentials.userId }).from(passkeyCredentials)).map((r) => r.id));
  const cassaforte = new Map((await db.select({ owner: vaults.ownerId, id: vaults.id }).from(vaults)).map((r) => [r.owner, r.id]));
  const voci = new Set(
    (await db.select({ v: items.vaultId, n: count() }).from(items).groupBy(items.vaultId)).filter((r) => Number(r.n) > 0).map((r) => r.v),
  );
  const conPersone = new Set((await db.select({ v: persons.vaultId, n: count() }).from(persons).groupBy(persons.vaultId)).map((r) => r.v));
  const fiducia = new Set((await db.selectDistinct({ id: persons.userId }).from(persons).where(isNotNull(persons.userId))).map((r) => r.id!));
  return iscritti
    .map((u) => {
      // Chi è arrivato con un invito come persona di fiducia non deve «finire» nulla.
      if (fiducia.has(u.id)) return null;
      let fase: FaseAvvio | null = null;
      const v = cassaforte.get(u.id);
      if (!conPasskey.has(u.id)) fase = 'passkey';
      else if (!v) fase = 'cassaforte';
      else if (!voci.has(v) && !conPersone.has(v)) fase = 'vuota';
      return fase ? { ...u, fase } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
}

export async function statoAvvio(db: Database, now = new Date(), giorni = 7): Promise<StatoAvvio> {
  const dal = giornoSvizzero(new Date(now.getTime() - (giorni - 1) * DAY));
  const righe = await db.select().from(startEvents).where(gte(startEvents.day, dal));
  const per = new Map<Dispositivo, Record<Passo, number>>();
  const totali = vuoti();
  for (const r of righe) {
    const d = (DISPOSITIVI as readonly string[]).includes(r.device) ? (r.device as Dispositivo) : 'altro';
    const p = r.step as Passo;
    if (!(PASSI as readonly string[]).includes(p)) continue;
    const riga = per.get(d) ?? vuoti();
    riga[p] += r.n;
    totali[p] += r.n;
    per.set(d, riga);
  }
  const perDispositivo = DISPOSITIVI.filter((d) => per.has(d)).map((d) => ({ dispositivo: d, passi: per.get(d)! }));
  const aMeta = (await fasi(db, new Date(now.getTime() - 30 * DAY), now))
    .sort((a, b) => b.il.getTime() - a.il.getTime())
    .map((u) => ({ nome: u.nome, email: u.email, iscrittoIl: u.il, fase: u.fase, aiutoInviato: !!u.aiuto }));
  return { giorni, perDispositivo, totali, aMeta };
}

const TESTI: Record<FaseAvvio, { oggetto: string; corpo: string }> = {
  passkey: {
    oggetto: 'MEMORIAE – ti sei fermato alla passkey?',
    corpo:
      'qualche giorno fa hai cominciato a creare la tua cassaforte MEMORIAE, ma la passkey (la chiave per entrare) non è stata creata.\n\n' +
      'Succede spesso, e quasi sempre si risolve così:\n' +
      '- dal telefono è più semplice: apri app.memoriae.ch e conferma con Face ID o con l\'impronta;\n' +
      '- su un Mac senza Touch ID, usa Chrome invece di Safari;\n' +
      '- quando il dispositivo chiede dove salvare la chiave, conferma quello che propone.\n\n' +
      'In un minuto, con un video: {guida}\n\n',
  },
  cassaforte: {
    oggetto: 'MEMORIAE – manca solo un passo',
    corpo:
      'la tua passkey è pronta, ma la cassaforte non è ancora stata creata: forse la pagina si è chiusa prima della fine.\n\n' +
      'Apri {app}, scegli «Ho già una cassaforte» ed entra con la passkey: MEMORIAE riprende da dove eri rimasto e ti mostra il codice di recupero da stampare.\n\n',
  },
  vuota: {
    oggetto: 'MEMORIAE – da dove cominciare',
    corpo:
      'la tua cassaforte è pronta, ma è ancora vuota. Il modo più veloce per cominciare:\n' +
      '- apri {app} e scegli «Trova tutto», poi «Scegli da un elenco»;\n' +
      '- segna la banca, la cassa malati, l\'operatore telefonico e gli altri servizi che usi: diventano voci della cassaforte;\n' +
      '- poi aggiungi una persona di fiducia, nella scheda «Persone».\n\n' +
      'Bastano dieci minuti, e non serve fare tutto in una volta.\n\n',
  },
};

/**
 * Lavoro periodico: un solo messaggio di aiuto a chi ha cominciato 3–7 giorni fa e non ha finito.
 * Nessuna proposta d'acquisto: solo come andare avanti, e la possibilità di rispondere.
 */
export async function aiutoAvvio(db: Database, mailer: Mailer, appOrigin: string, now = new Date()): Promise<number> {
  const daAiutare = (await fasi(db, new Date(now.getTime() - 7 * DAY), new Date(now.getTime() - 3 * DAY))).filter((u) => !u.aiuto);
  let inviate = 0;
  for (const u of daAiutare) {
    // Segnato prima dell'invio: anche se l'invio non riesce, non ripetiamo il messaggio.
    const [segnato] = await db
      .update(users)
      .set({ startHelpSentAt: now })
      .where(and(eq(users.id, u.id), isNull(users.startHelpSentAt)))
      .returning({ id: users.id });
    if (!segnato) continue;
    const t = TESTI[u.fase];
    await mailer.send({
      to: u.email,
      subject: t.oggetto,
      text:
        `Ciao ${u.nome.split(' ')[0]},\n` +
        t.corpo.replaceAll('{app}', appOrigin).replaceAll('{guida}', guidaInizia(appOrigin)) +
        'Se ti sei bloccato, rispondi a questa e-mail raccontando cosa è successo e con che telefono o computer: ti aiutiamo noi, di persona.\n\n' +
        'Un caro saluto,\nMEMORIAE\n\n' +
        'Questo è l\'unico messaggio di questo tipo: non te ne manderemo altri.',
    });
    inviate++;
  }
  return inviate;
}
