import { and, desc, eq, isNull, or } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db/client';
import { auditLog, cardOrders, persons, subscriptions, trialCheckouts, users, vaults } from '../db/schema';
import type { Mailer } from '../mail/mailer';
import { PAGAMENTI_IN_ARRIVO, PIANO_VITA, PLANS, type PaymentProvider, type PianoSalvato } from '../payments/provider';
import { applyPaymentEvent, ensureSubscription, planStatus } from '../payments/subscriptions';
import { requireUser } from './auth';
import { isFiduciary } from './persons';

const PlanBody = z.object({ piano: z.enum(['essenziale', 'famiglia']) });
const FamilyBody = z.object({ email: z.string().trim().toLowerCase().email().max(254).nullable() });
const Uuid = z.object({ id: z.string().uuid() });

export async function billingRoutes(app: FastifyInstance, opts: { db: Database; mailer: Mailer; payments: PaymentProvider; appOrigin: string }) {
  const { db, mailer, payments, appOrigin } = opts;
  const auth = requireUser(db);

  /** Prezzi pubblici. */
  app.get('/v1/piani', async () => ({
    piani: Object.entries(PLANS).map(([id, p]) => ({ id, nome: p.nome, chfAnno: p.chfAnno, descrizione: p.descrizione })),
    vita: { nome: PIANO_VITA.nome, chf: PIANO_VITA.chf, descrizione: PIANO_VITA.descrizione },
    ivaInclusa: true,
    pagamentoDiProva: payments.name === 'prova',
    pagamentiAttivi: payments.name !== 'in-arrivo',
  }));

  app.get('/v1/abbonamento', { preHandler: auth }, async (req) => planStatus(db, req.user!));

  app.post('/v1/abbonamento/checkout', { preHandler: auth }, async (req, reply) => {
    if (payments.name === 'in-arrivo') return reply.code(503).send({ errore: PAGAMENTI_IN_ARRIVO });
    const body = PlanBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ errore: 'Piano non valido' });
    const st = await planStatus(db, req.user!);
    if ((st.stato === 'attivo' || st.stato === 'in-ritardo') && !st.copertoDa) {
      return reply.code(409).send({ errore: 'Hai già un piano attivo: per cambiarlo usa «Gestisci pagamento»' });
    }
    const s = await ensureSubscription(db, req.user!.id);
    const { url } = await payments.createCheckout({
      userId: req.user!.id,
      email: req.user!.email,
      plan: body.data.piano,
      customerId: s.providerCustomerId,
      successUrl: `${appOrigin}/?pagato=1`,
      cancelUrl: `${appOrigin}/?pagato=0`,
      // Durante la prova i giorni gratuiti restano: l'anno pagato parte alla fine della prova.
      trialEnd: st.stato === 'prova' ? s.trialEndsAt : null,
    });
    await db.insert(auditLog).values({ actor: req.user!.id, action: 'pagamento-iniziato', details: { piano: body.data.piano, fornitore: payments.name } });
    return { url };
  });

  /** MEMORIAE a vita: un solo pagamento. Si può scegliere in prova, con un piano annuale attivo o dopo la scadenza. */
  app.post('/v1/abbonamento/vita', { preHandler: auth }, async (req, reply) => {
    if (payments.name === 'in-arrivo') return reply.code(503).send({ errore: PAGAMENTI_IN_ARRIVO });
    const st = await planStatus(db, req.user!);
    if (st.aVita) return reply.code(409).send({ errore: 'MEMORIAE è già tua a vita.' });
    const s = await ensureSubscription(db, req.user!.id);
    const { url } = await payments.createVitaCheckout({
      userId: req.user!.id,
      email: req.user!.email,
      customerId: s.providerCustomerId?.startsWith('prova-') ? null : s.providerCustomerId,
      successUrl: `${appOrigin}/?pagato=1`,
      cancelUrl: `${appOrigin}/?pagato=0`,
    });
    await db.insert(auditLog).values({ actor: req.user!.id, action: 'pagamento-iniziato', details: { piano: 'vita', fornitore: payments.name } });
    return { url };
  });

  /** Una persona di fiducia rinnova l'abbonamento al posto dell'intestatario (senza vedere la cassaforte). */
  app.post('/v1/fiducia/:vaultId/rinnova', { preHandler: auth }, async (req, reply) => {
    const v = z.object({ vaultId: z.string().uuid() }).safeParse(req.params);
    const body = PlanBody.safeParse(req.body);
    if (!v.success) return reply.code(404).send({ errore: 'Cassaforte non trovata' });
    if (!body.success) return reply.code(400).send({ errore: 'Piano non valido' });
    const [me] = await db
      .select({ p: persons, ownerId: vaults.ownerId, ownerEmail: users.email })
      .from(persons)
      .innerJoin(vaults, eq(vaults.id, persons.vaultId))
      .innerJoin(users, eq(users.id, vaults.ownerId))
      .where(and(eq(persons.vaultId, v.data.vaultId), eq(persons.userId, req.user!.id), eq(persons.inviteStatus, 'accettato')));
    if (!me || !isFiduciary(me.p.role)) return reply.code(403).send({ errore: 'Solo una persona di fiducia può rinnovare' });
    const st = await planStatus(db, { id: me.ownerId, email: me.ownerEmail });
    if (st.stato === 'attivo' || st.stato === 'in-ritardo') return reply.code(409).send({ errore: 'L\'abbonamento è già attivo: non serve rinnovarlo.' });
    const { url } = await payments.createCheckout({
      userId: me.ownerId,
      email: req.user!.email,
      plan: body.data.piano,
      customerId: null,
      payerUserId: req.user!.id,
      successUrl: `${appOrigin}/?pagato=1`,
      cancelUrl: `${appOrigin}/?pagato=0`,
    });
    await db.insert(auditLog).values({ actor: req.user!.id, action: 'rinnovo-per-altri', vaultId: v.data.vaultId, details: { piano: body.data.piano } });
    return { url };
  });

  app.post('/v1/abbonamento/gestisci', { preHandler: auth }, async (req, reply) => {
    const s = await ensureSubscription(db, req.user!.id);
    if (!s.providerCustomerId) return reply.code(409).send({ errore: 'Nessun pagamento da gestire' });
    return payments.createPortal(s.providerCustomerId, appOrigin);
  });

  /** Piano Famiglia: indica (o togli) il secondo adulto. Avrà la sua cassaforte, separata dalla tua. */
  app.put('/v1/abbonamento/famiglia', { preHandler: auth }, async (req, reply) => {
    const body = FamilyBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ errore: 'Indirizzo e-mail non valido' });
    const st = await planStatus(db, req.user!);
    if (st.piano !== 'famiglia' || st.copertoDa || (st.stato !== 'attivo' && st.stato !== 'in-ritardo')) {
      return reply.code(409).send({ errore: 'Serve un piano Famiglia attivo' });
    }
    if (body.data.email === req.user!.email.toLowerCase()) return reply.code(400).send({ errore: 'Indica l\'e-mail dell\'altra persona' });
    await db.update(subscriptions).set({ familyMemberEmail: body.data.email, updatedAt: new Date() }).where(eq(subscriptions.userId, req.user!.id));
    await db.insert(auditLog).values({ actor: req.user!.id, action: 'famiglia-aggiornata', details: { impostata: !!body.data.email } });
    if (body.data.email) {
      await mailer.send({
        to: body.data.email,
        subject: `${req.user!.name} ti ha incluso nel piano Famiglia di MEMORIAE`,
        text: `Ciao,\n${req.user!.name} ha incluso il tuo indirizzo nel suo piano Famiglia: puoi creare la tua cassaforte MEMORIAE senza pagare nulla.\nUsa questo indirizzo e-mail: ${appOrigin}\nLe vostre cassaforti restano separate: nessuno dei due vede quella dell'altro.`,
      });
    }
    return { ok: true };
  });

  // ---- Avvisi firmati del fornitore (Stripe) --------------------------------
  app.register(async (hook) => {
    // Serve il testo esatto ricevuto per verificare la firma.
    hook.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 512 * 1024 }, (_req, body, done) => done(null, body));
    hook.post('/v1/pagamenti/avvisi', async (req, reply) => {
      let ev;
      try {
        ev = await payments.parseWebhook(String(req.body), req.headers['stripe-signature'] as string | undefined);
      } catch {
        return reply.code(400).send({ errore: 'Avviso non valido' });
      }
      const esito = await applyPaymentEvent(db, mailer, ev, { payments });
      return { ricevuto: true, esito };
    });
  });

  // ---- Pagamento di prova (solo con il fornitore «prova») -------------------
  if (payments.name === 'prova') {
    app.get('/v1/pagamenti/prova/:id', { preHandler: auth }, async (req, reply) => {
      const p = Uuid.safeParse(req.params);
      const mio = or(eq(trialCheckouts.userId, req.user!.id), eq(trialCheckouts.payerUserId, req.user!.id));
      const [c] = p.success ? await db.select().from(trialCheckouts).where(and(eq(trialCheckouts.id, p.data.id), mio)) : [];
      if (!c) return reply.code(404).send({ errore: 'Pagamento non trovato' });
      const [o] = c.userId !== req.user!.id ? await db.select({ nome: users.name }).from(users).where(eq(users.id, c.userId)) : [];
      return { piano: c.plan, nome: c.plan === 'vita' ? PIANO_VITA.nome : PLANS[c.plan].nome, chf: c.amountChf, pagato: !!c.paidAt, per: o?.nome ?? null };
    });

    app.post('/v1/pagamenti/prova/:id/paga', { preHandler: auth }, async (req, reply) => {
      const p = Uuid.safeParse(req.params);
      if (!p.success) return reply.code(404).send({ errore: 'Pagamento non trovato' });
      const now = new Date();
      const [c] = await db
        .update(trialCheckouts)
        .set({ paidAt: now })
        .where(and(eq(trialCheckouts.id, p.data.id), or(eq(trialCheckouts.userId, req.user!.id), eq(trialCheckouts.payerUserId, req.user!.id)), isNull(trialCheckouts.paidAt)))
        .returning();
      if (!c) return reply.code(404).send({ errore: 'Pagamento non trovato o già fatto' });
      if (c.plan === 'vita') {
        // Stesso percorso dell'avviso vero; l'indirizzo della Carta inclusa lo chiede poi l'app.
        await applyPaymentEvent(db, mailer, { id: `prova-vita-${c.id}`, kind: 'vita-pagata', userId: c.userId, customerId: `prova-${c.userId}`, spedizione: null }, { payments });
        const [o] = await db
          .select({ id: cardOrders.id })
          .from(cardOrders)
          .where(and(eq(cardOrders.userId, c.userId), eq(cardOrders.amountChf, 0), eq(cardOrders.status, 'in-attesa')))
          .orderBy(desc(cardOrders.createdAt))
          .limit(1);
        return { ok: true, ordineCarta: o?.id ?? null };
      }
      // Come Stripe: pagando durante la prova, l'anno parte alla fine della prova.
      const sub = await ensureSubscription(db, c.userId);
      const paidUntil = new Date(Math.max(now.getTime(), sub.status === 'prova' && !sub.paidUntil ? sub.trialEndsAt.getTime() : 0));
      paidUntil.setFullYear(paidUntil.getFullYear() + 1);
      // Stesso percorso degli avvisi veri: così la prova esercita il codice di produzione.
      await applyPaymentEvent(db, mailer, { id: `prova-checkout-${c.id}`, kind: 'checkout-completato', userId: c.userId, customerId: `prova-${c.userId}`, subscriptionId: `prova-${c.id}`, plan: c.plan });
      await applyPaymentEvent(db, mailer, {
        id: `prova-abbonamento-${c.id}`,
        kind: 'abbonamento',
        userId: c.userId,
        customerId: `prova-${c.userId}`,
        subscriptionId: `prova-${c.id}`,
        plan: c.plan,
        status: 'attivo',
        paidUntil,
        cancelAtPeriodEnd: false,
      });
      return { ok: true };
    });
  }
}

/** Crea il «pagamento» per la pagina di prova. */
export function trialCheckoutFactory(db: Database) {
  return async (req: { userId: string; plan: PianoSalvato; payerUserId?: string | null }) => {
    const [c] = await db
      .insert(trialCheckouts)
      .values({ userId: req.userId, plan: req.plan, amountChf: req.plan === 'vita' ? PIANO_VITA.chf : PLANS[req.plan].chfAnno, payerUserId: req.payerUserId ?? null })
      .returning({ id: trialCheckouts.id });
    return c!.id;
  };
}
