import { randomInt } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../db/client';
import { auditLog, giftCodes, giftOrders, subscriptions } from '../db/schema';
import type { Mailer } from '../mail/mailer';
import { PLANS } from './provider';
import { ensureSubscription } from './subscriptions';

/**
 * MEMORIAE in regalo: chi regala compra uno o più anni del piano Essenziale e riceve un codice per ognuno.
 * Chi riceve il codice crea la propria cassaforte e lo attiva: un anno pagato, i giorni di prova restano.
 */
export const PREZZO_REGALO_CHF = PLANS.essenziale.chfAnno;
/** Indirizzo dell'app per i collegamenti nelle e-mail (impostato all'avvio). */
export const origineRegali = { app: 'http://localhost:5173' };
const ALFABETO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function nuovoCodiceRegalo(): string {
  let c = '';
  for (let i = 0; i < 8; i++) c += ALFABETO[randomInt(ALFABETO.length)];
  return `RG-${c.slice(0, 4)}-${c.slice(4)}`;
}

/** Accetta il codice scritto in qualsiasi modo: minuscole, spazi, senza trattini, con o senza «RG». */
export function normalizzaCodiceRegalo(s: string): string | null {
  let t = s.toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (t.startsWith('RG') && t.length === 10) t = t.slice(2);
  if (t.length !== 8 || [...t].some((ch) => !ALFABETO.includes(ch))) return null;
  return `RG-${t.slice(0, 4)}-${t.slice(4)}`;
}

/** Pagina del sito dove si scrive il codice regalo: app.memoriae.ch → memoriae.ch/regalo. */
export function paginaRegalo(appOrigin: string): string {
  return guidaInizia(appOrigin).replace(/\/inizia$/, '/regalo');
}

/** Pagina «Come cominciare» del sito: app.memoriae.ch → memoriae.ch/inizia. */
export function guidaInizia(appOrigin: string): string {
  try {
    const u = new URL(appOrigin);
    if (u.hostname.startsWith('app.')) return `${u.protocol}//${u.hostname.slice(4)}/inizia`;
  } catch {
    /* indirizzo strano: si usa quello del sito pubblico */
  }
  return 'https://memoriae.ch/inizia';
}

/** Pagamento ricevuto: si creano i codici e si mandano a chi ha regalato. Una sola volta per ordine. */
export async function markGiftOrderPaid(db: Database, mailer: Mailer, appOrigin: string, orderId: string): Promise<boolean> {
  const [o] = await db
    .update(giftOrders)
    .set({ paidAt: new Date() })
    .where(and(eq(giftOrders.id, orderId), isNull(giftOrders.paidAt)))
    .returning();
  if (!o) return false;
  const codici: string[] = [];
  while (codici.length < o.quantity) {
    const c = nuovoCodiceRegalo();
    const r = await db.insert(giftCodes).values({ code: c, orderId: o.id }).onConflictDoNothing().returning({ code: giftCodes.code });
    if (r.length) codici.push(c);
  }
  await db.insert(auditLog).values({ actor: 'fornitore-pagamenti', action: 'regali-pagati', details: { ordine: o.id, quantita: o.quantity } });
  await mailer.send({
    to: o.buyerEmail,
    subject: o.quantity === 1 ? 'MEMORIAE in regalo – il tuo codice' : `MEMORIAE in regalo – i tuoi ${o.quantity} codici`,
    text:
      `Ciao ${o.buyerName.split(' ')[0]},\ngrazie: abbiamo ricevuto il pagamento (CHF ${o.amountChf}).\n\n` +
      `Ogni codice vale un anno di MEMORIAE (piano Essenziale) per una persona:\n\n` +
      codici.map((c) => `  ${c}   →   ${appOrigin}/?regalo=${c}`).join('\n') +
      `\n\nCome si usa: chi riceve il regalo apre il collegamento (oppure va su ${paginaRegalo(appOrigin)} e scrive il codice), ` +
      `crea la propria cassaforte e il regalo si attiva automaticamente. Non serve nessun dato di pagamento.\n\n` +
      `Puoi stampare il codice in un biglietto o inoltrare il collegamento per e-mail. Ogni codice si usa una sola volta.\n\n` +
      `Per chi lo riceve c'è una guida semplice, passo per passo: ${guidaInizia(appOrigin)}`,
  });
  return true;
}

export type EsitoRiscatto = { ok: true; validoFinoAl: Date } | { ok: false; errore: string };

/** Attiva un codice regalo sull'abbonamento di chi lo usa: un anno in più, senza perdere i giorni di prova. */
export async function riscattaCodice(db: Database, userId: string, testo: string, now = new Date()): Promise<EsitoRiscatto> {
  const codice = normalizzaCodiceRegalo(testo);
  if (!codice) return { ok: false, errore: 'Il codice non è scritto bene: controlla le 8 lettere e cifre dopo «RG».' };
  return db.transaction(async (tx) => {
    const [c] = await tx
      .select({ code: giftCodes.code, redeemedAt: giftCodes.redeemedAt, paidAt: giftOrders.paidAt })
      .from(giftCodes)
      .innerJoin(giftOrders, eq(giftOrders.id, giftCodes.orderId))
      .where(eq(giftCodes.code, codice));
    if (!c || !c.paidAt) return { ok: false as const, errore: 'Questo codice non esiste. Controlla di averlo scritto giusto.' };
    if (c.redeemedAt) return { ok: false as const, errore: 'Questo codice è già stato usato.' };
    const s = await ensureSubscription(tx as unknown as Database, userId);
    if (s.plan === 'vita' && s.status === 'attivo') {
      return { ok: false as const, errore: 'MEMORIAE è già tua a vita: il codice puoi regalarlo a un\'altra persona.' };
    }
    if (s.providerSubscriptionId && s.status === 'attivo' && !s.cancelAtPeriodEnd && s.paidUntil && s.paidUntil > now) {
      return { ok: false as const, errore: 'Hai già un abbonamento che si rinnova da solo: il codice puoi regalarlo a un\'altra persona.' };
    }
    // L'anno parte dalla fine di ciò che c'è già: prova ancora in corso o periodo già pagato.
    const base = Math.max(now.getTime(), s.paidUntil?.getTime() ?? 0, s.status === 'prova' && !s.paidUntil ? s.trialEndsAt.getTime() : 0);
    const fino = new Date(base);
    fino.setFullYear(fino.getFullYear() + 1);
    const preso = await tx
      .update(giftCodes)
      .set({ redeemedBy: userId, redeemedAt: now })
      .where(and(eq(giftCodes.code, codice), isNull(giftCodes.redeemedAt)))
      .returning({ code: giftCodes.code });
    if (!preso.length) return { ok: false as const, errore: 'Questo codice è già stato usato.' };
    await tx
      .update(subscriptions)
      .set({
        plan: s.plan === 'famiglia' && s.paidUntil && s.paidUntil > now ? s.plan : 'essenziale',
        status: 'attivo',
        paidUntil: fino,
        graceNotices: 0,
        graceFiduciariesNoticeAt: null,
        deletionNoticeAt: null,
        vaultDeletedAt: null,
        updatedAt: now,
      })
      .where(eq(subscriptions.userId, userId));
    await tx.insert(auditLog).values({ actor: userId, action: 'regalo-attivato', details: { codice: codice.slice(0, 7) + '…', fino: fino.toISOString() } });
    return { ok: true as const, validoFinoAl: fino };
  });
}
