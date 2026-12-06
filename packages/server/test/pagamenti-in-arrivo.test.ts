import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import type { Database } from '../src/db/client';
import { cardOrders, giftOrders } from '../src/db/schema';
import { MemoryMailer } from '../src/mail/mailer';
import { PagamentiInArrivo } from '../src/payments/provider';
import { MemoryBlobStore } from '../src/storage/blobs';
import { DevKeyCustody } from '../src/storage/custody';
import { createFakePasskeys, createTestDatabase } from './helpers';
import { createWorld } from './world';

let db: Database;
let close: () => Promise<void>;
let app: FastifyInstance;
const mailer = new MemoryMailer();
const { utente } = createWorld(() => app, mailer);

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  app = buildApp({
    db,
    custody: new DevKeyCustody(db, new Uint8Array(32).fill(8)),
    appOrigin: 'http://localhost:5173',
    passkeys: createFakePasskeys(),
    blobs: new MemoryBlobStore(),
    mailer,
    cookieSecure: false,
    logLevel: 'silent',
    payments: new PagamentiInArrivo(),
    anteprima: false,
  });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await close();
});

describe('pagamenti «disponibili a breve»', () => {
  it('nessun pagamento parte e nessun ordine resta a metà; la prova continua', async () => {
    const piani = (await app.inject({ method: 'GET', url: '/v1/piani' })).json();
    expect(piani).toMatchObject({ pagamentiAttivi: false, pagamentoDiProva: false });
    expect((await app.inject({ method: 'GET', url: '/v1/regali/prezzo' })).json().pagamentiAttivi).toBe(false);

    const u = await utente('Anna Brevi', 'anna.brevi@example.ch');
    const h = { cookie: u.session };
    for (const [url, payload] of [
      ['/v1/abbonamento/checkout', { piano: 'essenziale' }],
      ['/v1/abbonamento/vita', {}],
      ['/v1/carte/ordina', { quantita: 1 }],
    ] as const) {
      const r = await app.inject({ method: 'POST', url, headers: h, payload });
      expect(r.statusCode, url).toBe(503);
      expect(r.json().errore).toMatch(/a breve/);
    }
    const g = await app.inject({ method: 'POST', url: '/v1/regali/ordina', payload: { nome: 'Studio', email: 'studio@example.ch', quantita: 2 } });
    expect(g.statusCode).toBe(503);
    expect(await db.select().from(giftOrders)).toHaveLength(0);
    expect(await db.select().from(cardOrders)).toHaveLength(0);
    expect((await app.inject({ method: 'GET', url: '/v1/abbonamento', headers: h })).json().stato).toBe('prova');
    expect((await app.inject({ method: 'GET', url: '/v1/carte', headers: h })).json().pagamentiAttivi).toBe(false);
  });
});
