import { and, count, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Database } from '../db/client';
import { activationCases, auditLog, cardOrders, giftCodes, giftOrders, items, persons, subscriptions, users, vaults } from '../db/schema';
import type { Mailer } from '../mail/mailer';
import { PIANO_VITA, PLANS } from './provider';
import { GRACE_DAYS, TRIAL_DAYS, fineCopertura } from './subscriptions';
import { statoAvvio, type StatoAvvio } from '../domain/avvio';
import { statoVisite, type StatoVisite } from '../domain/visite';

/**
 * Andamento commerciale per l'operatore: iscritti, piani, prove in scadenza, rinnovi, regali, carte.
 * Legge solo dati che il server conosce già (nomi, e-mail, date, conteggi): mai il contenuto delle cassaforti.
 */
const DAY = 24 * 3600 * 1000;

export type StatoCommerciale = 'prova' | 'attivo' | 'a-vita' | 'in-ritardo' | 'famiglia-coperto' | 'grazia' | 'scaduto';

export interface Cliente {
  nome: string;
  email: string;
  iscrittoIl: Date;
  da: string | null;
  stato: StatoCommerciale;
  piano: string | null;
  /** Fine della prova, rinnovo, o inizio della grazia secondo lo stato. */
  data: Date | null;
  voci: number;
  persone: number;
  disdetto: boolean;
}

export interface Andamento {
  generatoIl: Date;
  iscritti: { oggi: number; settimana: number; mese: number; totale: number; comeFiducia: number };
  piani: { prova: number; essenziale: number; famiglia: number; vita: number; inRitardo: number; grazia: number; scaduti: number; disdetti: number };
  /** Valore dei rinnovi annuali in corso (Essenziale e Famiglia) e incasso dei piani a vita. */
  valore: { ricorrenteAnnuoChf: number; vitaChf: number };
  /** Prove che finiscono nei prossimi 7 giorni, senza piano pagato. */
  proveInScadenza: Cliente[];
  /** Piani annuali da rinnovare nei prossimi 30 giorni. */
  rinnovi: Cliente[];
  /** Scaduti da ricontattare: sono nei 90 giorni di grazia. */
  inGrazia: Cliente[];
  ultimiIscritti: Cliente[];
  regali: { ordiniPagati: number; codiciVenduti: number; codiciAttivati: number; incassoChf: number; daIncassareChf: number };
  carte: { daSpedire: number; carteDaSpedire: number };
  aperture: { daVerificare: number };
  /** Dove si fermano le persone durante l'attivazione (ultimi 7 giorni) e chi è rimasto a metà. */
  avvio: StatoAvvio;
  /** Visite al sito memoriae.ch negli ultimi 7 giorni (anonime). */
  sito: StatoVisite;
}

/** Giorno e ora a Zurigo (il riepilogo parte la mattina, ora svizzera). */
export function oraSvizzera(now: Date): { giorno: string; ora: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return { giorno: `${p('year')}-${p('month')}-${p('day')}`, ora: Number(p('hour')) };
}

function inizioGiornoSvizzero(now: Date): Date {
  // Mezzanotte a Zurigo: si torna indietro delle ore e dei minuti locali trascorsi.
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const n = (t: string) => Number(parts.find((x) => x.type === t)?.value ?? 0);
  return new Date(now.getTime() - ((n('hour') * 60 + n('minute')) * 60 + n('second')) * 1000 - now.getMilliseconds());
}

export async function andamento(db: Database, now = new Date()): Promise<Andamento> {
  const righe = await db
    .select({ u: users, s: subscriptions })
    .from(users)
    .leftJoin(subscriptions, eq(subscriptions.userId, users.id));

  const vociPer = new Map<string, number>();
  for (const r of await db.select({ owner: vaults.ownerId, n: count() }).from(items).innerJoin(vaults, eq(vaults.id, items.vaultId)).groupBy(vaults.ownerId)) {
    vociPer.set(r.owner, Number(r.n));
  }
  const personePer = new Map<string, number>();
  for (const r of await db.select({ owner: vaults.ownerId, n: count() }).from(persons).innerJoin(vaults, eq(vaults.id, persons.vaultId)).where(eq(persons.lettersOnly, false)).groupBy(vaults.ownerId)) {
    personePer.set(r.owner, Number(r.n));
  }
  const fiducia = new Set((await db.selectDistinct({ id: persons.userId }).from(persons).where(isNotNull(persons.userId))).map((r) => r.id!));

  const pagato = (s: typeof subscriptions.$inferSelect) =>
    (s.status === 'attivo' || s.status === 'in-ritardo' || s.status === 'annullato') && !!s.paidUntil && s.paidUntil.getTime() > now.getTime();
  // Secondi adulti coperti da un piano Famiglia pagato.
  const coperti = new Set(
    righe.filter((r) => r.s && r.s.plan === 'famiglia' && r.s.familyMemberEmail && pagato(r.s)).map((r) => r.s!.familyMemberEmail!.toLowerCase()),
  );

  const clienti: Cliente[] = righe.map(({ u, s }) => {
    const base = {
      nome: u.name,
      email: u.email,
      iscrittoIl: u.createdAt,
      da: u.source,
      voci: vociPer.get(u.id) ?? 0,
      persone: personePer.get(u.id) ?? 0,
      piano: s?.plan ?? null,
      disdetto: false,
    };
    const fineProva = s?.trialEndsAt ?? new Date(u.createdAt.getTime() + TRIAL_DAYS * DAY);
    if (s && pagato(s)) {
      if (s.plan === 'vita' && s.status === 'attivo') return { ...base, stato: 'a-vita', data: null };
      return { ...base, stato: s.status === 'in-ritardo' ? 'in-ritardo' : 'attivo', data: s.paidUntil, disdetto: s.status === 'annullato' || s.cancelAtPeriodEnd };
    }
    if (coperti.has(u.email.toLowerCase())) return { ...base, stato: 'famiglia-coperto', piano: 'famiglia', data: null };
    if (now.getTime() < fineProva.getTime()) return { ...base, stato: 'prova', data: fineProva };
    const fine = s ? fineCopertura(s) : fineProva;
    return { ...base, stato: now.getTime() < fine.getTime() + GRACE_DAYS * DAY ? 'grazia' : 'scaduto', data: fine };
  });

  const oggi = inizioGiornoSvizzero(now).getTime();
  const dopo = (giorni: number) => (c: Cliente) => c.iscrittoIl.getTime() >= now.getTime() - giorni * DAY;
  const piani = { prova: 0, essenziale: 0, famiglia: 0, vita: 0, inRitardo: 0, grazia: 0, scaduti: 0, disdetti: 0 };
  for (const c of clienti) {
    if (c.stato === 'prova') piani.prova++;
    else if (c.stato === 'a-vita') piani.vita++;
    else if (c.stato === 'attivo' || c.stato === 'in-ritardo') {
      if (c.piano === 'famiglia') piani.famiglia++;
      else piani.essenziale++;
      if (c.stato === 'in-ritardo') piani.inRitardo++;
      if (c.disdetto) piani.disdetti++;
    } else if (c.stato === 'grazia') piani.grazia++;
    else if (c.stato === 'scaduto') piani.scaduti++;
  }
  const ricorrenti = clienti.filter((c) => (c.stato === 'attivo' || c.stato === 'in-ritardo') && !c.disdetto);
  const valore = {
    ricorrenteAnnuoChf: ricorrenti.reduce((t, c) => t + (c.piano === 'famiglia' ? PLANS.famiglia.chfAnno : PLANS.essenziale.chfAnno), 0),
    vitaChf: piani.vita * PIANO_VITA.chf,
  };

  const perData = (a: Cliente, b: Cliente) => (a.data?.getTime() ?? 0) - (b.data?.getTime() ?? 0);
  const entro = (giorni: number) => (c: Cliente) => !!c.data && c.data.getTime() <= now.getTime() + giorni * DAY;

  const [reg] = await db
    .select({ ordini: count(), codici: sql<number>`coalesce(sum(${giftOrders.quantity}), 0)`, chf: sql<number>`coalesce(sum(${giftOrders.amountChf}), 0)` })
    .from(giftOrders)
    .where(and(isNotNull(giftOrders.paidAt), or(eq(giftOrders.viaFattura, false), isNotNull(giftOrders.fatturaPagataAt))));
  const [aperte] = await db
    .select({ chf: sql<number>`coalesce(sum(${giftOrders.amountChf}), 0)` })
    .from(giftOrders)
    .where(and(eq(giftOrders.viaFattura, true), isNull(giftOrders.fatturaPagataAt)));
  const [att] = await db.select({ n: count() }).from(giftCodes).where(isNotNull(giftCodes.redeemedAt));
  const [car] = await db
    .select({ n: count(), q: sql<number>`coalesce(sum(${cardOrders.quantity}), 0)` })
    .from(cardOrders)
    .where(eq(cardOrders.status, 'pagato'));
  const [ape] = await db.select({ n: count() }).from(activationCases).where(inArray(activationCases.status, ['richiesta', 'in-verifica']));

  return {
    generatoIl: now,
    iscritti: {
      oggi: clienti.filter((c) => c.iscrittoIl.getTime() >= oggi).length,
      settimana: clienti.filter(dopo(7)).length,
      mese: clienti.filter(dopo(30)).length,
      totale: clienti.length,
      comeFiducia: righe.filter((r) => fiducia.has(r.u.id)).length,
    },
    piani,
    valore,
    proveInScadenza: clienti.filter((c) => c.stato === 'prova' && entro(7)(c)).sort(perData),
    rinnovi: clienti.filter((c) => (c.stato === 'attivo' || c.stato === 'in-ritardo') && entro(30)(c)).sort(perData),
    inGrazia: clienti.filter((c) => c.stato === 'grazia').sort(perData),
    ultimiIscritti: [...clienti].sort((a, b) => b.iscrittoIl.getTime() - a.iscrittoIl.getTime()).slice(0, 10),
    regali: { ordiniPagati: Number(reg?.ordini ?? 0), codiciVenduti: Number(reg?.codici ?? 0), codiciAttivati: Number(att?.n ?? 0), incassoChf: Number(reg?.chf ?? 0), daIncassareChf: Number(aperte?.chf ?? 0) },
    carte: { daSpedire: Number(car?.n ?? 0), carteDaSpedire: Number(car?.q ?? 0) },
    aperture: { daVerificare: Number(ape?.n ?? 0) },
    avvio: await statoAvvio(db, now),
    sito: await statoVisite(db, now),
  };
}

const giorno = (d: Date | null) =>
  d ? new Intl.DateTimeFormat('it-CH', { timeZone: 'Europe/Zurich', day: 'numeric', month: 'long' }).format(d) : '';

const riga = (c: Cliente, extra = '') =>
  `- ${c.nome} <${c.email}>${extra}${c.voci || c.persone ? ` · ${c.voci} voci, ${c.persone} persone` : ' · cassaforte ancora vuota'}${c.da ? ` · da ${c.da}` : ''}`;

/** Testo dell'e-mail di riepilogo per gli operatori. */
export function testoRiepilogo(a: Andamento, appOrigin: string): { subject: string; text: string } {
  const ieri = a.ultimiIscritti.filter((c) => c.iscrittoIl.getTime() >= a.generatoIl.getTime() - DAY);
  const p = a.piani;
  const parti: string[] = [];
  parti.push(
    `Iscritti: ${ieri.length} nelle ultime 24 ore, ${a.iscritti.settimana} in 7 giorni, ${a.iscritti.totale} in tutto` +
      (a.iscritti.comeFiducia ? ` (${a.iscritti.comeFiducia} arrivati come persona di fiducia)` : '') +
      '.',
  );
  parti.push(
    `Piani: ${p.prova} in prova · ${p.essenziale} Essenziale · ${p.famiglia} Famiglia · ${p.vita} a vita` +
      (p.inRitardo ? ` · ${p.inRitardo} con pagamento in ritardo` : '') +
      (p.grazia ? ` · ${p.grazia} scaduti in grazia` : '') +
      '.',
  );
  parti.push(`Rinnovi annuali in corso: CHF ${a.valore.ricorrenteAnnuoChf} all'anno. Piani a vita: CHF ${a.valore.vitaChf}.`);
  if (ieri.length) parti.push(`Nuovi iscritti:\n${ieri.map((c) => riga(c)).join('\n')}`);
  if (a.proveInScadenza.length) parti.push(`Prove che finiscono entro 7 giorni (da contattare):\n${a.proveInScadenza.map((c) => riga(c, ` · fine prova ${giorno(c.data)}`)).join('\n')}`);
  const disdetti = a.rinnovi.filter((c) => c.disdetto);
  if (disdetti.length) parti.push(`Non rinnoveranno (rinnovo disattivato):\n${disdetti.map((c) => riga(c, ` · scade ${giorno(c.data)}`)).join('\n')}`);
  const sitoIeri = a.sito.perGiorno[1];
  if (a.sito.visite) {
    const fonti = a.sito.perProvenienza.slice(0, 4).map((p) => `${p.provenienza} ${p.visite}`).join(', ');
    parti.push(`Sito memoriae.ch: ieri ${sitoIeri?.visite ?? 0} visite; negli ultimi 7 giorni ${a.sito.visite} visite e ${a.sito.pagine} pagine viste (${fonti}).`);
  }
  const av = a.avvio;
  if (av.totali.benvenuto || av.totali.modulo) {
    parti.push(
      `Attivazione negli ultimi 7 giorni: ${av.totali.benvenuto} hanno aperto l'app, ${av.totali.modulo} hanno premuto «Crea la tua cassaforte», ` +
        `${av.totali.passkey} sono arrivati alla passkey, ${av.totali.errore} errori, ${av.totali.creata} cassaforti create.`,
    );
  }
  const FASE = { passkey: 'fermo alla passkey', cassaforte: 'passkey fatta, cassaforte non creata', vuota: 'cassaforte vuota' } as const;
  const nuoviAMeta = av.aMeta.filter((u) => u.iscrittoIl.getTime() >= a.generatoIl.getTime() - 7 * DAY && u.fase !== 'vuota');
  if (nuoviAMeta.length) parti.push(`Rimasti a metà (si possono aiutare):\n${nuoviAMeta.map((u) => `- ${u.nome} <${u.email}> · ${FASE[u.fase]}`).join('\n')}`);
  const daFare: string[] = [];
  if (a.carte.daSpedire) daFare.push(a.carte.carteDaSpedire === 1 ? '1 Carta da spedire' : `${a.carte.carteDaSpedire} Carte da spedire (${a.carte.daSpedire} ordini)`);
  if (a.aperture.daVerificare) daFare.push(`${a.aperture.daVerificare} richieste di apertura da verificare`);
  if (daFare.length) parti.push(`Da fare: ${daFare.join(' · ')}.`);
  parti.push(`Tutti i dettagli nella scheda Operatore: ${appOrigin}/?operatore`);
  const subject = `MEMORIAE – andamento: ${ieri.length} nuovi iscritti, ${a.proveInScadenza.length} prove in scadenza`;
  return { subject, text: `Buongiorno,\necco l'andamento di MEMORIAE.\n\n${parti.join('\n\n')}\n` };
}

/** Ogni mattina dopo le 8 (ora svizzera) gli operatori ricevono il riepilogo, una volta al giorno. */
export async function riepilogoOperatori(
  ctx: { db: Database; mailer: Mailer; appOrigin: string; operatori: string[] },
  now = new Date(),
): Promise<number> {
  if (!ctx.operatori.length) return 0;
  const { giorno: oggi, ora } = oraSvizzera(now);
  if (ora < 8) return 0;
  const [gia] = await ctx.db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(eq(auditLog.action, 'riepilogo-operatori'), sql`${auditLog.details}->>'giorno' = ${oggi}`))
    .limit(1);
  if (gia) return 0;
  // Prima si registra, poi si invia: un errore di posta non fa partire dieci copie.
  await ctx.db.insert(auditLog).values({ actor: 'sistema', action: 'riepilogo-operatori', details: { giorno: oggi } });
  const { subject, text } = testoRiepilogo(await andamento(ctx.db, now), ctx.appOrigin);
  for (const to of ctx.operatori) await ctx.mailer.send({ to, subject, text });
  return ctx.operatori.length;
}
