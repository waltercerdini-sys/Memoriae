import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db/client';
import { auditLog, giftCodes, giftOrders } from '../db/schema';
import type { Mailer } from '../mail/mailer';
import { PAGAMENTI_IN_ARRIVO, type PaymentProvider } from '../payments/provider';
import { markGiftOrderPaid, PREZZO_REGALO_CHF, riscattaCodice } from '../payments/regali';
import { requireUser } from './auth';

const Ordine = z.object({
  nome: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email().max(254),
  quantita: z.number().int().min(1).max(50),
});
const Uuid = z.object({ id: z.string().uuid() });

/** MEMORIAE in regalo: acquisto pubblico (anche senza cassaforte) e attivazione del codice. */
export async function regaliRoutes(app: FastifyInstance, opts: { db: Database; mailer: Mailer; payments: PaymentProvider; appOrigin: string }) {
  const { db, mailer, payments, appOrigin } = opts;
  const auth = requireUser(db);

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
}
