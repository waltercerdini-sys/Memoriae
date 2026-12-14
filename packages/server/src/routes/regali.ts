import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db/client';
import { auditLog, giftCodes, giftOrders } from '../db/schema';
import type { Mailer } from '../mail/mailer';
import { PAGAMENTI_IN_ARRIVO, type PaymentProvider } from '../payments/provider';
import { creaOrdineFattura, mandaCodiciStudio, markGiftOrderPaid, PREZZO_REGALO_CHF, riscattaCodice } from '../payments/regali';
import { requireUser } from './auth';

const Ordine = z.object({
  nome: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  quantita: z.number().int().min(1).max(50),
});
const Uuid = z.object({ id: z.string().uuid() });

/** MEMORIAE in regalo: acquisto pubblico (anche senza cassaforte) e attivazione del codice. */
export async function regaliRoutes(app: FastifyInstance, opts: { db: Database; mailer: Mailer; payments: PaymentProvider; appOrigin: string; operatori?: string[] }) {
  const { db, mailer, payments, appOrigin } = opts;
  const auth = requireUser(db);
  const operatori = opts.operatori ?? [];
  const modalitaProva = operatori.length === 0;
  const requireOperator = async (req: FastifyRequest, reply: FastifyReply) => {
    await auth(req, reply);
    if (reply.sent) return;
    if (!modalitaProva && !operatori.includes(req.user!.email.toLowerCase())) return reply.code(403).send({ errore: 'Riservato agli operatori' });
  };

  app.get('/v1/regali/prezzo', async () => ({ chf: PREZZO_REGALO_CHF, pagamentoDiProva: payments.name === 'prova', pagamentiAttivi: payments.name !== 'in-arrivo' }));

  app.post('/v1/regali/ordina', async (req, reply) => {
    if (payments.name === 'in-arrivo') return reply.code(503).send({ errore: PAGAMENTI_IN_ARRIVO });
    const b = Ordine.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ errore: 'Controlla nome, e-mail e numero di regali (da 1 a 50)' });
    const [o] = await db
      .insert(giftOrders)
      .values({ buyerName: b.data.nome, buyerEmail: b.data.email, quantity: b.data.quantita, amountChf: b.data.quantita * PREZZO_REGALO_CHF })
      .returning();
    const { url } = await payments.createGiftCheckout({
      orderId: o!.id,
      email: b.data.email,
      quantity: b.data.quantita,
      chfCadauno: PREZZO_REGALO_CHF,
      successUrl: `${appOrigin}/regala?ordine=${o!.id}`,
      cancelUrl: `${appOrigin}/regala`,
    });
    await db.insert(auditLog).values({ actor: 'pubblico', action: 'regalo-ordinato', details: { ordine: o!.id, quantita: o!.quantity } });
    return { url };
  });

  /** Dopo il pagamento: i codici si vedono anche qui (l'indirizzo della pagina non si indovina). */
  app.get('/v1/regali/:id', async (req, reply) => {
    const p = Uuid.safeParse(req.params);
    const [o] = p.success ? await db.select().from(giftOrders).where(eq(giftOrders.id, p.data.id)) : [];
    if (!o) return reply.code(404).send({ errore: 'Ordine non trovato' });
    const codici = o.paidAt ? await db.select({ codice: giftCodes.code, usato: giftCodes.redeemedAt }).from(giftCodes).where(eq(giftCodes.orderId, o.id)) : [];
    return {
      quantita: o.quantity,
      chf: o.amountChf,
      pagato: !!o.paidAt,
      email: o.buyerEmail,
      codici: codici.map((c) => ({ codice: c.codice, usato: !!c.usato, collegamento: `${appOrigin}/?regalo=${c.codice}` })),
    };
  });

  if (payments.name === 'prova') {
    app.post('/v1/regali/:id/paga-prova', async (req, reply) => {
      const p = Uuid.safeParse(req.params);
      if (!p.success) return reply.code(404).send({ errore: 'Ordine non trovato' });
      await markGiftOrderPaid(db, mailer, appOrigin, p.data.id);
      return { ok: true };
    });
  }

  app.post('/v1/regalo/riscatta', { preHandler: auth }, async (req, reply) => {
    const b = z.object({ codice: z.string().max(40) }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ errore: 'Scrivi il codice regalo' });
    const r = await riscattaCodice(db, req.user!.id, b.data.codice);
    if (!r.ok) return reply.code(400).send({ errore: r.errore });
    return { validoFinoAl: r.validoFinoAl };
  });

  // ---- Regali su fattura (scheda Operatore) ---------------------------------

  const OrdineFattura = z.object({
    studio: z.string().trim().min(1).max(160),
    email: z.string().trim().toLowerCase().email().max(254),
    quantita: z.number().int().min(1).max(500),
    chfCadauno: z.number().int().min(0).max(1000).optional(),
    nota: z.string().trim().max(500).optional(),
    mandaEmail: z.boolean().optional(),
  });

  /** Elenco degli ordini su fattura, con lo stato di ogni codice. */
  app.get('/v1/operatore/regali', { preHandler: requireOperator }, async () => {
    const ordini = await db.select().from(giftOrders).where(eq(giftOrders.viaFattura, true)).orderBy(desc(giftOrders.createdAt));
    const codici = ordini.length
      ? await db.select().from(giftCodes).where(inArray(giftCodes.orderId, ordini.map((o) => o.id)))
      : [];
    return {
      chfCadauno: PREZZO_REGALO_CHF,
      ordini: ordini.map((o) => ({
        id: o.id,
        studio: o.buyerName,
        email: o.buyerEmail,
        quantita: o.quantity,
        chf: o.amountChf,
        nota: o.nota,
        creatoIl: o.createdAt,
        fatturaPagataIl: o.fatturaPagataAt,
        codici: codici
          .filter((c) => c.orderId === o.id)
          .map((c) => ({ codice: c.code, usatoIl: c.redeemedAt, bloccatoIl: c.bloccatoAt, collegamento: `${appOrigin}/?regalo=${c.code}` })),
      })),
    };
  });

  app.post('/v1/operatore/regali', { preHandler: requireOperator }, async (req, reply) => {
    const b = OrdineFattura.safeParse(req.body);
    if (!b.success) return reply.code(400).send({ errore: 'Controlla nome dello studio, e-mail e numero di codici (da 1 a 500)' });
    const r = await creaOrdineFattura(db, { ...b.data, chfCadauno: b.data.chfCadauno ?? PREZZO_REGALO_CHF, operatore: req.user!.id });
    if (b.data.mandaEmail) {
      await mandaCodiciStudio(mailer, appOrigin, { buyerName: b.data.studio, buyerEmail: b.data.email, amountChf: b.data.quantita * (b.data.chfCadauno ?? PREZZO_REGALO_CHF) }, r.codici);
    }
    return { id: r.id, codici: r.codici };
  });

  /** Manda (di nuovo) allo studio i codici ancora validi. */
  app.post('/v1/operatore/regali/:id/manda', { preHandler: requireOperator }, async (req, reply) => {
    const p = Uuid.safeParse(req.params);
    const [o] = p.success ? await db.select().from(giftOrders).where(and(eq(giftOrders.id, p.data.id), eq(giftOrders.viaFattura, true))) : [];
    if (!o) return reply.code(404).send({ errore: 'Ordine non trovato' });
    const codici = await db.select().from(giftCodes).where(and(eq(giftCodes.orderId, o.id), isNull(giftCodes.redeemedAt), isNull(giftCodes.bloccatoAt)));
    if (!codici.length) return reply.code(400).send({ errore: 'Nessun codice ancora valido da mandare' });
    await mandaCodiciStudio(mailer, appOrigin, o, codici.map((c) => c.code));
    return { ok: true, mandati: codici.length };
  });

  /** Fattura pagata (o tolta la spunta, se segnata per errore). */
  app.post('/v1/operatore/regali/:id/pagato', { preHandler: requireOperator }, async (req, reply) => {
    const p = Uuid.safeParse(req.params);
    const b = z.object({ pagato: z.boolean() }).safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ errore: 'Richiesta non valida' });
    const r = await db
      .update(giftOrders)
      .set({ fatturaPagataAt: b.data.pagato ? new Date() : null })
      .where(and(eq(giftOrders.id, p.data.id), eq(giftOrders.viaFattura, true)))
      .returning({ id: giftOrders.id });
    if (!r.length) return reply.code(404).send({ errore: 'Ordine non trovato' });
    await db.insert(auditLog).values({ actor: req.user!.id, action: b.data.pagato ? 'fattura-regali-pagata' : 'fattura-regali-non-pagata', details: { ordine: p.data.id } });
    return { ok: true };
  });

  /** Blocca (o sblocca) i codici non ancora usati di un ordine, tutti o solo alcuni. */
  app.post('/v1/operatore/regali/:id/blocca', { preHandler: requireOperator }, async (req, reply) => {
    const p = Uuid.safeParse(req.params);
    const b = z.object({ bloccato: z.boolean(), codici: z.array(z.string().max(20)).max(500).optional() }).safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send({ errore: 'Richiesta non valida' });
    const [o] = await db.select().from(giftOrders).where(and(eq(giftOrders.id, p.data.id), eq(giftOrders.viaFattura, true)));
    if (!o) return reply.code(404).send({ errore: 'Ordine non trovato' });
    const filtro = [eq(giftCodes.orderId, o.id), isNull(giftCodes.redeemedAt)];
    if (b.data.codici?.length) filtro.push(inArray(giftCodes.code, b.data.codici));
    const r = await db
      .update(giftCodes)
      .set({ bloccatoAt: b.data.bloccato ? new Date() : null })
      .where(and(...filtro))
      .returning({ code: giftCodes.code });
    await db.insert(auditLog).values({ actor: req.user!.id, action: b.data.bloccato ? 'regali-bloccati' : 'regali-sbloccati', details: { ordine: o.id, quantita: r.length } });
    return { ok: true, cambiati: r.length };
  });
}
