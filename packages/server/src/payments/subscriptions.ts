import { markCardOrderPaid } from '../cards/orders';
import { markGiftOrderPaid, origineRegali } from './regali';
import { and, count, eq, gt, isNull, lte, notInArray } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db/client';
import { auditLog, cardOrders, items, paymentEvents, persons, subscriptions, users, vaults } from '../db/schema';
import type { Mailer } from '../mail/mailer';
import { PIANO_VITA, PLANS, VITA_FINO_AL, type PaymentEvent, type PaymentProvider, type PianoSalvato } from './provider';

/**
 * Regole dell'abbonamento:
 * - 30 giorni di prova con tutte le funzioni, senza dare dati di pagamento;
 * - si può pagare anche durante la prova: i giorni gratuiti restano, l'anno pagato parte alla fine della prova;
 * - dopo la scadenza (fine prova o abbonamento non rinnovato) ci sono 90 giorni di grazia: la cassaforte si legge
 *   ma non si modifica, e la protezione resta attiva (Carta, controlli, richieste di apertura);
 * - dopo i 90 giorni non si possono più chiedere nuove aperture; le aperture già in corso, i rilasci e i recuperi
 *   continuano sempre. La cassaforte viene svuotata 12 mesi dopo la fine della grazia, con avviso 30 giorni prima;
 * - le persone di fiducia possono rinnovare l'abbonamento al posto dell'intestatario.
 */
export const TRIAL_DAYS = 30;
export const GRACE_DAYS = 90;
export const KEEP_AFTER_GRACE_DAYS = 365;
/** Pagamento non riuscito: il fornitore riprova; nel frattempo tutto continua a funzionare. */
const DAY = 24 * 3600 * 1000;

export type SubscriptionRow = typeof subscriptions.$inferSelect;
export type PlanState = 'prova' | 'attivo' | 'in-ritardo' | 'grazia' | 'scaduto';

export interface PlanStatus {
  stato: PlanState;
  piano: PianoSalvato | null;
  /** MEMORIAE a vita: nessuna scadenza e nessun rinnovo. */
  aVita: boolean;
  provaFinoAl: Date;
  validoFinoAl: Date | null;
  rinnovoAutomatico: boolean;
  famiglia: string | null;
  copertoDa: string | null;
  puoScrivere: boolean;
  haPortale: boolean;
  /** Dopo la scadenza: quando è scaduto, fin quando dura la grazia, quando la cassaforte verrà svuotata. */
  scadutoIl: Date | null;
  graziaFinoAl: Date | null;
  svuotataIl: Date | null;
}

/** Fine della copertura: il periodo pagato se c'è stato, altrimenti la fine della prova. */
export function fineCopertura(s: Pick<SubscriptionRow, 'paidUntil' | 'trialEndsAt'>): Date {
  return s.paidUntil && s.paidUntil.getTime() > s.trialEndsAt.getTime() ? s.paidUntil : s.trialEndsAt;
}

export function scadenze(s: Pick<SubscriptionRow, 'paidUntil' | 'trialEndsAt'>) {
  const fine = fineCopertura(s);
  const grazia = new Date(fine.getTime() + GRACE_DAYS * DAY);
  return { fine, grazia, svuotamento: new Date(grazia.getTime() + KEEP_AFTER_GRACE_DAYS * DAY) };
}

export async function ensureSubscription(db: Database, userId: string): Promise<SubscriptionRow> {
  const [row] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1);
  if (row) return row;
  const [u] = await db.select({ createdAt: users.createdAt }).from(users).where(eq(users.id, userId));
  const start = u?.createdAt ?? new Date();
  await db
    .insert(subscriptions)
    .values({ userId, trialEndsAt: new Date(start.getTime() + TRIAL_DAYS * DAY) })
    .onConflictDoNothing();
  const [created] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1);
  return created!;
}

const paid = (s: SubscriptionRow, now: Date) =>
  (s.status === 'attivo' || s.status === 'in-ritardo' || s.status === 'annullato') && !!s.paidUntil && s.paidUntil.getTime() > now.getTime();

export async function planStatus(db: Database, user: { id: string; email: string }, now = new Date()): Promise<PlanStatus> {
  const s = await ensureSubscription(db, user.id);
  const aVita = s.plan === 'vita' && s.status === 'attivo';
  const base = {
    piano: s.plan,
    aVita,
    provaFinoAl: s.trialEndsAt,
    validoFinoAl: aVita ? null : s.paidUntil,
    rinnovoAutomatico: !aVita && s.status === 'attivo' && !s.cancelAtPeriodEnd,
    famiglia: s.plan === 'famiglia' ? s.familyMemberEmail : null,
    copertoDa: null as string | null,
    haPortale: !!s.providerCustomerId,
    scadutoIl: null as Date | null,
    graziaFinoAl: null as Date | null,
    svuotataIl: null as Date | null,
  };
  if (paid(s, now)) {
    return { ...base, stato: s.status === 'in-ritardo' ? 'in-ritardo' : 'attivo', puoScrivere: true };
  }
  // Secondo adulto del piano Famiglia di qualcun altro.
  const [fam] = await db
    .select({ s: subscriptions, nome: users.name })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .where(and(eq(subscriptions.plan, 'famiglia'), eq(subscriptions.familyMemberEmail, user.email.toLowerCase())));
  if (fam && fam.s.userId !== user.id && paid(fam.s, now)) {
    return { ...base, stato: 'attivo', piano: 'famiglia', aVita: false, validoFinoAl: fam.s.paidUntil, rinnovoAutomatico: false, famiglia: null, copertoDa: fam.nome, puoScrivere: true };
  }
  if (now.getTime() < s.trialEndsAt.getTime()) return { ...base, stato: 'prova', puoScrivere: true };
  const d = scadenze(s);
  return {
    ...base,
    stato: now.getTime() < d.grazia.getTime() ? 'grazia' : 'scaduto',
    puoScrivere: false,
    scadutoIl: d.fine,
    graziaFinoAl: d.grazia,
    svuotataIl: s.vaultDeletedAt ?? d.svuotamento,
  };
}

/** La protezione della cassaforte è attiva (prova, piano pagato o 90 giorni di grazia): si possono chiedere aperture. */
export async function protezioneAttiva(db: Database, vaultId: string, now = new Date()): Promise<{ attiva: boolean; graziaFinoAl: Date | null }> {
  const [o] = await db.select({ id: users.id, email: users.email }).from(vaults).innerJoin(users, eq(users.id, vaults.ownerId)).where(eq(vaults.id, vaultId));
  if (!o) return { attiva: false, graziaFinoAl: null };
  const st = await planStatus(db, o, now);
  return { attiva: st.stato !== 'scaduto', graziaFinoAl: st.graziaFinoAl };
}

/** Quanto c'è già nella cassaforte (solo conteggi: il contenuto resta cifrato). */
export async function contenutoCassaforte(db: Database, userId: string): Promise<{ voci: number; persone: number; lettere: number }> {
  const [v] = await db.select({ id: vaults.id }).from(vaults).where(eq(vaults.ownerId, userId));
  if (!v) return { voci: 0, persone: 0, lettere: 0 };
  const [voci] = await db.select({ n: count() }).from(items).where(and(eq(items.vaultId, v.id), notInArray(items.type, ['lettera', 'ricordo'])));
  const [lettere] = await db.select({ n: count() }).from(items).where(and(eq(items.vaultId, v.id), eq(items.type, 'lettera')));
  const [pers] = await db.select({ n: count() }).from(persons).where(eq(persons.vaultId, v.id));
  return { voci: Number(voci?.n ?? 0), persone: Number(pers?.n ?? 0), lettere: Number(lettere?.n ?? 0) };
}

/** «14 voci, 2 persone di fiducia e una lettera» (vuoto se non c'è niente). */
export function descriviContenuto(c: { voci: number; persone: number; lettere: number }): string {
  const parti = [
    c.voci ? (c.voci === 1 ? 'una voce' : `${c.voci} voci`) : '',
    c.persone ? (c.persone === 1 ? 'una persona' : `${c.persone} persone`) : '',
    c.lettere ? (c.lettere === 1 ? 'una lettera' : `${c.lettere} lettere`) : '',
  ].filter(Boolean);
  if (parti.length <= 1) return parti.join('');
  return `${parti.slice(0, -1).join(', ')} e ${parti[parti.length - 1]}`;
}

/** preHandler per le rotte che aggiungono o modificano contenuti (dopo requireUser). */
export function requireWritablePlan(db: Database) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user) return reply.code(401).send({ errore: 'Accesso richiesto' });
    const st = await planStatus(db, req.user);
    if (!st.puoScrivere) {
      return reply.code(402).send({
        errore: 'La prova gratuita è finita: per aggiungere o modificare scegli un piano. Ciò che hai già preparato resta valido per i tuoi cari.',
        codice: 'piano-richiesto',
      });
    }
  };
}

/** Applica un evento del fornitore, una sola volta per evento. */
export async function applyPaymentEvent(
  db: Database,
  mailer: Mailer,
  ev: PaymentEvent,
  opts: { payments?: Pick<PaymentProvider, 'cancelSubscription'> } = {},
): Promise<'applicato' | 'già-visto' | 'ignorato'> {
  const inserted = await db.insert(paymentEvents).values({ id: ev.id, type: ev.kind }).onConflictDoNothing().returning({ id: paymentEvents.id });
  if (inserted.length === 0) return 'già-visto';

  if (ev.kind === 'ignorato') return 'ignorato';

  if (ev.kind === 'carte-pagate') return (await markCardOrderPaid(db, mailer, ev.orderId, ev.spedizione)) ? 'applicato' : 'ignorato';

  if (ev.kind === 'regali-pagati') return (await markGiftOrderPaid(db, mailer, origineRegali.app, ev.orderId)) ? 'applicato' : 'ignorato';

  if (ev.kind === 'vita-pagata') return (await applicaVita(db, mailer, ev, opts.payments)) ? 'applicato' : 'ignorato';

  if (ev.kind === 'checkout-completato') {
    if (!ev.userId) return 'ignorato';
    await ensureSubscription(db, ev.userId);
    await db
      .update(subscriptions)
      .set({
        providerCustomerId: ev.customerId,
        ...(ev.subscriptionId ? { providerSubscriptionId: ev.subscriptionId } : {}),
        ...(ev.plan ? { plan: ev.plan } : {}),
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.userId, ev.userId));
    await db.insert(auditLog).values({ actor: 'fornitore-pagamenti', action: 'pagamento-avviato', details: { utente: ev.userId, piano: ev.plan } });
    return 'applicato';
  }

  if (ev.kind === 'abbonamento') {
    let userId = ev.userId;
    if (!userId) {
      const [s] = await db.select({ userId: subscriptions.userId }).from(subscriptions).where(eq(subscriptions.providerCustomerId, ev.customerId));
      userId = s?.userId ?? null;
    }
    if (!userId) return 'ignorato';
    const before = await ensureSubscription(db, userId);
    // Chi è passato a vita non torna indietro per un avviso del vecchio abbonamento annuale (per esempio la sua chiusura).
    if (before.plan === 'vita' && before.status === 'attivo') return 'ignorato';
    await db
      .update(subscriptions)
      .set({
        status: ev.status,
        providerCustomerId: ev.customerId,
        providerSubscriptionId: ev.subscriptionId,
        ...(ev.plan ? { plan: ev.plan } : {}),
        ...(ev.paidUntil ? { paidUntil: ev.paidUntil } : {}),
        cancelAtPeriodEnd: ev.cancelAtPeriodEnd,
        // Pagato: si riparte da capo con gli avvisi di scadenza.
        ...(ev.status === 'attivo' ? { graceNotices: 0, graceFiduciariesNoticeAt: null, deletionNoticeAt: null, vaultDeletedAt: null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(subscriptions.userId, userId));
    await db.insert(auditLog).values({ actor: 'fornitore-pagamenti', action: 'abbonamento-aggiornato', details: { utente: userId, stato: ev.status, piano: ev.plan } });
    if (before.status !== 'attivo' && ev.status === 'attivo') {
      const [u] = await db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, userId));
      const plan = ev.plan ?? (before.plan === 'vita' ? null : before.plan);
      if (u && plan) {
        await mailer.send({
          to: u.email,
          subject: `MEMORIAE – grazie, il piano ${PLANS[plan].nome} è attivo`,
          text: `Ciao ${u.name.split(' ')[0]},\nil pagamento è andato a buon fine${ev.paidUntil ? ` e il piano vale fino al ${ev.paidUntil.toLocaleDateString('it-CH')}` : ''}.\nLa ricevuta arriva dal servizio di pagamento.`,
        });
      }
    }
    return 'applicato';
  }

  // pagamento-fallito
  const [s] = await db
    .select({ email: users.email, name: users.name })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .where(eq(subscriptions.providerCustomerId, ev.customerId));
  if (s) {
    await mailer.send({
      to: s.email,
      subject: 'MEMORIAE – il rinnovo non è andato a buon fine',
      text: `Ciao ${s.name.split(' ')[0]},\nnon siamo riusciti a rinnovare il tuo piano. Riproveremo nei prossimi giorni.\nPuoi aggiornare il metodo di pagamento dall'app, alla voce «Il tuo piano».\nLa tua cassaforte e ciò che hai preparato restano validi.`,
    });
  }
  return 'applicato';
}

/**
 * MEMORIAE a vita pagata: niente più scadenze, l'eventuale abbonamento annuale si chiude (senza altri addebiti)
 * e si prepara l'ordine della Carta inclusa, con l'indirizzo dato al pagamento.
 */
async function applicaVita(
  db: Database,
  mailer: Mailer,
  ev: Extract<PaymentEvent, { kind: 'vita-pagata' }>,
  payments?: Pick<PaymentProvider, 'cancelSubscription'>,
): Promise<boolean> {
  const [u] = await db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, ev.userId));
  if (!u) return false;
  const before = await ensureSubscription(db, ev.userId);
  const chiudeAnnuale = !!before.providerSubscriptionId && before.plan !== 'vita';
  if (chiudeAnnuale && payments) {
    try {
      await payments.cancelSubscription(before.providerSubscriptionId!);
    } catch (e) {
      // Non blocca: l'operatore lo vede nel registro e chiude l'abbonamento a mano.
      await db.insert(auditLog).values({ actor: 'sistema', action: 'chiusura-abbonamento-non-riuscita', details: { utente: ev.userId, errore: (e as Error).message } });
    }
  }
  await db
    .update(subscriptions)
    .set({
      plan: 'vita',
      status: 'attivo',
      paidUntil: VITA_FINO_AL,
      cancelAtPeriodEnd: false,
      ...(ev.customerId ? { providerCustomerId: ev.customerId } : {}),
      providerSubscriptionId: null,
      familyMemberEmail: null,
      graceNotices: 0,
      graceFiduciariesNoticeAt: null,
      deletionNoticeAt: null,
      vaultDeletedAt: null,
      updatedAt: new Date(),
    })
    .where(eq(subscriptions.userId, ev.userId));
  await db.insert(auditLog).values({ actor: 'fornitore-pagamenti', action: 'vita-attivata', details: { utente: ev.userId } });

  // La Carta inclusa: un ordine da CHF 0. Con l'indirizzo è subito pronto da spedire; senza, l'app lo chiede.
  const [v] = await db.select({ id: vaults.id }).from(vaults).where(eq(vaults.ownerId, ev.userId));
  if (v) {
    const [o] = await db.insert(cardOrders).values({ userId: ev.userId, vaultId: v.id, quantity: 1, amountChf: 0, gift: false }).returning({ id: cardOrders.id });
    if (o && ev.spedizione) await markCardOrderPaid(db, mailer, o.id, ev.spedizione);
  }

  await mailer.send({
    to: u.email,
    subject: 'MEMORIAE – grazie, ora è tua a vita',
    text:
      `Ciao ${u.name.split(' ')[0]},\n` +
      `il pagamento di CHF ${PIANO_VITA.chf} è andato a buon fine: la tua cassaforte MEMORIAE non ha più scadenze né rinnovi.\n` +
      `Resta attiva finché vivi e, dopo, finché le tue persone di fiducia hanno ricevuto ciò che hai preparato per loro.\n\n` +
      (chiudeAnnuale ? `Il tuo abbonamento annuale è stato chiuso: non ci saranno altri addebiti.\n\n` : '') +
      (ev.spedizione
        ? `La Carta MEMORIAE inclusa è in preparazione: ti scriviamo quando parte.\n`
        : `Per la Carta MEMORIAE inclusa ti chiediamo l'indirizzo nell'app, alla voce «Carta MEMORIAE».\n`) +
      `La fattura (IVA 8,1% inclusa) arriva per e-mail dal servizio di pagamento.`,
  });
  return true;
}

/** Lavoro periodico: avviso 7 giorni prima della fine della prova, con quello che c'è già nella cassaforte. */
export async function trialReminders(db: Database, mailer: Mailer, appOrigin: string, now: Date): Promise<number> {
  let sent = 0;
  const soon = await db
    .select({ s: subscriptions, email: users.email, name: users.name })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .where(
      and(
        eq(subscriptions.status, 'prova'),
        isNull(subscriptions.paidUntil),
        isNull(subscriptions.trialReminderSentAt),
        gt(subscriptions.trialEndsAt, now),
        lte(subscriptions.trialEndsAt, new Date(now.getTime() + 7 * DAY)),
      ),
    );
  for (const { s, email, name } of soon) {
    const st = await planStatus(db, { id: s.userId, email }, now);
    if (st.stato !== 'prova') continue; // coperto da un piano Famiglia o già pagato
    const c = await contenutoCassaforte(db, s.userId);
    if (!c.voci && !c.persone && !c.lettere) {
      // Cassaforte vuota (per esempio chi ha solo accettato un invito): nessun avviso.
      await db.update(subscriptions).set({ trialReminderSentAt: now }).where(eq(subscriptions.userId, s.userId));
      continue;
    }
    const gia = descriviContenuto(c);
    await mailer.send({
      to: email,
      subject: 'MEMORIAE – la prova gratuita finisce tra pochi giorni',
      text:
        `Ciao ${name.split(' ')[0]},\n` +
        `nella tua cassaforte ci sono già ${gia}. Per tenerle protette, continua con MEMORIAE.\n\n` +
        `La prova gratuita finisce il ${s.trialEndsAt.toLocaleDateString('it-CH')}. Puoi scegliere un piano già adesso: i giorni di prova che restano non li perdi.\n` +
        `Da CHF ${PLANS.essenziale.chfAnno} all'anno, con TWINT o con carta: ${appOrigin}\n\n` +
        `Se non scegli nulla, la cassaforte resta com'è e la protezione resta attiva per altri ${GRACE_DAYS} giorni.`,
    });
    await db.update(subscriptions).set({ trialReminderSentAt: now }).where(eq(subscriptions.userId, s.userId));
    sent++;
  }
  return sent;
}
