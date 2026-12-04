import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import type { Database } from '../src/db/client';
import { cardOrders, subscriptions } from '../src/db/schema';
import { MemoryMailer } from '../src/mail/mailer';
import { StripeProvider } from '../src/payments/provider';
import { MemoryBlobStore } from '../src/storage/blobs';
import { DevKeyCustody } from '../src/storage/custody';
import { createFakePasskeys, createTestDatabase } from './helpers';
import { createWorld, type TestUser } from './world';

let db: Database;
let close: () => Promise<void>;
let app: FastifyInstance;
let stripeApp: FastifyInstance;
const mailer = new MemoryMailer();
const appOrigin = 'http://localhost:5173';
const { utente } = createWorld(() => app, mailer);
const WHSEC = 'whsec_prova_vita';
const stripeCalls: { url: string; method: string; body: URLSearchParams }[] = [];

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  const common = {
    db,
    custody: new DevKeyCustody(db, new Uint8Array(32).fill(6)),
    appOrigin,
    passkeys: createFakePasskeys(),
    blobs: new MemoryBlobStore(),
    mailer,
    cookieSecure: false,
    logLevel: 'silent',
  };
  app = buildApp(common);
  await app.ready();
  const fetchFn = (async (url: string, init: RequestInit) => {
    stripeCalls.push({
      url,
      method: String(init.method),
      body: new URLSearchParams(String(init.body ?? '')),
    });
    return new Response(JSON.stringify({ url: 'https://checkout.stripe.com/c/pay/x' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  stripeApp = buildApp({
    ...common,
    payments: new StripeProvider({
      secretKey: 'sk_test_x',
      webhookSecret: WHSEC,
      prices: { essenziale: 'price_ess', famiglia: 'price_fam' },
      taxRateId: 'txr_iva81',
      invoiceFooter: 'Valmara14 Sagl – N. IVA CHE-362.105.402 IVA',
      fetchFn,
    }),
  });
  await stripeApp.ready();
});
afterAll(async () => {
  await app.close();
  await stripeApp.close();
  await close();
});

const req = (a: FastifyInstance, u: TestUser | null, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  a.inject({
    method,
    url,
    headers: u ? { cookie: u.session } : {},
    payload: payload as never,
  });
const idOf = async (u: TestUser) => (await req(app, u, 'GET', '/v1/io')).json().utente.id as string;

function avviso(event: object) {
  const body = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', WHSEC).update(`${t}.${body}`).digest('hex');
  return stripeApp.inject({
    method: 'POST',
    url: '/v1/pagamenti/avvisi',
    headers: {
      'content-type': 'application/json',
      'stripe-signature': `t=${t},v1=${sig}`,
    },
    payload: body,
  });
}

describe('MEMORIAE a vita', () => {
  it('offre il piano a vita con il prezzo IVA inclusa', async () => {
    const r = (await req(app, null, 'GET', '/v1/piani')).json();
    expect(r.vita).toMatchObject({ nome: 'A vita', chf: 899 });
    expect(r.ivaInclusa).toBe(true);
  });

  it("in prova: paga, diventa a vita senza scadenza e chiede l'indirizzo per la Carta inclusa", async () => {
    const u = await utente('Vera Vita', 'vera.vita@esempio.ch');
    const { url } = (await req(app, u, 'POST', '/v1/abbonamento/vita')).json();
    const id = new URL(url).searchParams.get('pagamento')!;
    expect((await req(app, u, 'GET', `/v1/pagamenti/prova/${id}`)).json()).toMatchObject({ nome: 'A vita', chf: 899, pagato: false });

    const pagato = (await req(app, u, 'POST', `/v1/pagamenti/prova/${id}/paga`)).json();
    expect(pagato.ordineCarta).toBeTruthy();

    const st = (await req(app, u, 'GET', '/v1/abbonamento')).json();
    expect(st).toMatchObject({
      stato: 'attivo',
      piano: 'vita',
      aVita: true,
      validoFinoAl: null,
      rinnovoAutomatico: false,
      puoScrivere: true,
    });
    expect(mailer.sent.some((m) => m.to === 'vera.vita@esempio.ch' && m.subject.includes('a vita'))).toBe(true);

    // La Carta inclusa: ordine da CHF 0, l'indirizzo arriva dalla pagina dell'app.
    const indirizzo = {
      nome: 'Vera Vita',
      riga1: 'Via Lago 1',
      cap: '6822',
      citta: 'Arogno',
      paese: 'CH',
    };
    expect((await req(app, u, 'POST', `/v1/carte/ordini/${pagato.ordineCarta}/paga-prova`, indirizzo)).statusCode).toBe(200);
    const [o] = await db.select().from(cardOrders).where(eq(cardOrders.id, pagato.ordineCarta));
    expect(o).toMatchObject({
      amountChf: 0,
      status: 'pagato',
      shippingCity: 'Arogno',
    });
    expect(mailer.sent.some((m) => m.to === 'vera.vita@esempio.ch' && m.text.includes('inclusa in MEMORIAE a vita'))).toBe(true);

    // Una volta sola, e niente abbonamento annuale sopra.
    expect((await req(app, u, 'POST', '/v1/abbonamento/vita')).statusCode).toBe(409);
    expect(
      (
        await req(app, u, 'POST', '/v1/abbonamento/checkout', {
          piano: 'essenziale',
        })
      ).statusCode,
    ).toBe(409);
  });

  it("Stripe: ogni pagamento chiede nome e indirizzo e porta l'IVA 8,1% inclusa; i pagamenti unici hanno la fattura", async () => {
    const u = await utente('Fabrizio Fattura', 'fabrizio.fattura@esempio.ch');
    stripeCalls.length = 0;
    await req(stripeApp, u, 'POST', '/v1/abbonamento/checkout', {
      piano: 'essenziale',
    });
    await req(stripeApp, u, 'POST', '/v1/abbonamento/vita');
    const [annuo, vita] = stripeCalls.map((c) => c.body);
    expect(annuo!.get('mode')).toBe('subscription');
    expect(annuo!.get('billing_address_collection')).toBe('required');
    expect(annuo!.get('line_items[0][tax_rates][0]')).toBe('txr_iva81');

    expect(vita!.get('mode')).toBe('payment');
    expect(vita!.get('line_items[0][price_data][unit_amount]')).toBe('89900');
    expect(vita!.get('line_items[0][tax_rates][0]')).toBe('txr_iva81');
    expect(vita!.get('billing_address_collection')).toBe('required');
    expect(vita!.get('invoice_creation[enabled]')).toBe('true');
    expect(vita!.get('invoice_creation[invoice_data][footer]')).toContain('CHE-362.105.402');
    expect(vita!.get('customer_creation')).toBe('always');
    expect(vita!.get('shipping_address_collection[allowed_countries][0]')).toBe('CH');
    expect(vita!.get('metadata[vita]')).toBe(await idOf(u));

    // Anche regali: fattura e IVA.
    stripeCalls.length = 0;
    await stripeApp.inject({
      method: 'POST',
      url: '/v1/regali/ordina',
      payload: { nome: 'Rita Regalo', email: 'rita@esempio.ch', quantita: 2 },
    });
    const regalo = stripeCalls[0]!.body;
    expect(regalo.get('invoice_creation[enabled]')).toBe('true');
    expect(regalo.get('line_items[0][tax_rates][0]')).toBe('txr_iva81');
    expect(regalo.get('billing_address_collection')).toBe('required');
  });

  it("Stripe: chi ha l'abbonamento annuale passa a vita, il vecchio abbonamento si chiude e non lo riporta indietro", async () => {
    const u = await utente('Aldo Annuale', 'aldo.annuale@esempio.ch');
    const userId = await idOf(u);
    const fine = Math.floor(Date.now() / 1000) + 300 * 86400;
    await avviso({
      id: 'evt_sub_aldo',
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_aldo',
          customer: 'cus_aldo',
          status: 'active',
          metadata: { userId, piano: 'essenziale' },
          items: { data: [{ current_period_end: fine }] },
        },
      },
    });
    expect((await req(app, u, 'GET', '/v1/abbonamento')).json()).toMatchObject({
      stato: 'attivo',
      piano: 'essenziale',
    });

    stripeCalls.length = 0;
    const r = await avviso({
      id: 'evt_vita_aldo',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_vita',
          customer: 'cus_aldo',
          client_reference_id: userId,
          metadata: { vita: userId },
          collected_information: {
            shipping_details: {
              name: 'Aldo Annuale',
              address: {
                line1: 'Via Monte 2',
                postal_code: '6900',
                city: 'Lugano',
                country: 'CH',
              },
            },
          },
          custom_fields: [{ key: 'presso', text: { value: 'Casa Serena' } }],
        },
      },
    });
    expect(r.json().esito).toBe('applicato');
    expect(stripeCalls.some((c) => c.method === 'DELETE' && c.url.endsWith('/subscriptions/sub_aldo'))).toBe(true);

    const st = (await req(app, u, 'GET', '/v1/abbonamento')).json();
    expect(st).toMatchObject({ piano: 'vita', aVita: true, stato: 'attivo' });
    const [o] = await db
      .select()
      .from(cardOrders)
      .where(and(eq(cardOrders.userId, userId), eq(cardOrders.amountChf, 0)));
    expect(o).toMatchObject({
      status: 'pagato',
      shippingCity: 'Lugano',
      shippingCareOf: 'Casa Serena',
    });

    // La chiusura del vecchio abbonamento arriva dopo: non deve togliere il piano a vita.
    await avviso({
      id: 'evt_sub_aldo_fine',
      type: 'customer.subscription.deleted',
      data: {
        object: {
          id: 'sub_aldo',
          customer: 'cus_aldo',
          status: 'canceled',
          metadata: { userId, piano: 'essenziale' },
        },
      },
    });
    const [s] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId));
    expect(s).toMatchObject({ plan: 'vita', status: 'attivo' });
    expect(mailer.sent.some((m) => m.to === 'aldo.annuale@esempio.ch' && m.text.includes('abbonamento annuale è stato chiuso'))).toBe(true);
  });
});
