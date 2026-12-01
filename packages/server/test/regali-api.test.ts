import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import type { Database } from '../src/db/client';
import { subscriptions } from '../src/db/schema';
import { MemoryMailer } from '../src/mail/mailer';
import { normalizzaCodiceRegalo, nuovoCodiceRegalo } from '../src/payments/regali';
import { MemoryBlobStore } from '../src/storage/blobs';
import { DevKeyCustody } from '../src/storage/custody';
import { createFakePasskeys, createTestDatabase } from './helpers';
import { createWorld, type TestUser } from './world';

let db: Database;
let close: () => Promise<void>;
let app: FastifyInstance;
const mailer = new MemoryMailer();
const appOrigin = 'http://localhost:5173';
const { utente } = createWorld(() => app, mailer);

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  app = buildApp({ db, custody: new DevKeyCustody(db, new Uint8Array(32).fill(3)), appOrigin, passkeys: createFakePasskeys(), blobs: new MemoryBlobStore(), mailer, cookieSecure: false, logLevel: 'silent' });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await close();
});

const req = (u: TestUser | null, method: 'GET' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: u ? { cookie: u.session } : {}, payload: payload as never });

async function compra(quantita: number) {
  const r = await req(null, 'POST', '/v1/regali/ordina', { nome: 'Studio Fiduciario Rossi', email: 'studio.rossi@example.ch', quantita });
  expect(r.statusCode).toBe(200);
  const id = new URL(r.json().url).searchParams.get('prova')!;
  expect((await req(null, 'GET', `/v1/regali/${id}`)).json()).toMatchObject({ pagato: false, codici: [] });
  expect((await req(null, 'POST', `/v1/regali/${id}/paga-prova`)).statusCode).toBe(200);
  return (await req(null, 'GET', `/v1/regali/${id}`)).json() as { pagato: boolean; chf: number; codici: { codice: string; collegamento: string }[] };
}

describe('MEMORIAE in regalo', () => {
  it('codici leggibili e tolleranti', () => {
    const c = nuovoCodiceRegalo();
    expect(c).toMatch(/^RG-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    expect(normalizzaCodiceRegalo(c.toLowerCase().replace(/-/g, ' '))).toBe(c);
    expect(normalizzaCodiceRegalo(c.slice(3))).toBe(c);
    expect(normalizzaCodiceRegalo('RG-1111-0000')).toBeNull();
  });

  it('una fiduciaria compra 3 regali senza avere una cassaforte e riceve i codici', async () => {
    const o = await compra(3);
    expect(o).toMatchObject({ pagato: true, chf: 177 });
    expect(o.codici).toHaveLength(3);
    const mail = mailer.sent.find((m) => m.to === 'studio.rossi@example.ch')!;
    expect(mail.subject).toContain('3 codici');
    for (const c of o.codici) expect(mail.text).toContain(c.codice);
    expect(mail.text).toContain('/?regalo=');
  });

  it('chi riceve il regalo lo attiva: un anno dopo la fine della prova, una sola volta', async () => {
    const [c] = (await compra(1)).codici;
    const u = await utente('Gina Regalata', 'gina.r@example.ch');
    const prova = (await req(u, 'GET', '/v1/abbonamento')).json();
    const r = await req(u, 'POST', '/v1/regalo/riscatta', { codice: c!.codice.toLowerCase() });
    expect(r.statusCode).toBe(200);
    const st = (await req(u, 'GET', '/v1/abbonamento')).json();
    expect(st).toMatchObject({ stato: 'attivo', piano: 'essenziale', puoScrivere: true });
    const atteso = new Date(prova.provaFinoAl);
    atteso.setFullYear(atteso.getFullYear() + 1);
    expect(Math.abs(new Date(st.validoFinoAl).getTime() - atteso.getTime())).toBeLessThan(5000);
    const altro = await utente('Ugo Secondo', 'ugo.r@example.ch');
    const due = await req(altro, 'POST', '/v1/regalo/riscatta', { codice: c!.codice });
    expect(due.statusCode).toBe(400);
    expect(due.json().errore).toContain('già stato usato');
    expect((await req(altro, 'POST', '/v1/regalo/riscatta', { codice: 'RG-2345-6789' })).json().errore).toContain('non esiste');
  });

  it('un secondo regalo allunga di un altro anno; chi ha un abbonamento che si rinnova da solo non può usarlo', async () => {
    const [a, b, c] = (await compra(3)).codici;
    const u = await utente('Lea Doppia', 'lea.r@example.ch');
    const uno = (await req(u, 'POST', '/v1/regalo/riscatta', { codice: a!.codice })).json();
    const due = (await req(u, 'POST', '/v1/regalo/riscatta', { codice: b!.codice })).json();
    expect(new Date(due.validoFinoAl).getFullYear() - new Date(uno.validoFinoAl).getFullYear()).toBe(1);
    const s = await utente('Sergio Stripe', 'sergio.r@example.ch');
    const id = (await req(s, 'GET', '/v1/io')).json().utente.id as string;
    await req(s, 'GET', '/v1/abbonamento');
    await db
      .update(subscriptions)
      .set({ providerSubscriptionId: 'sub_x', status: 'attivo', paidUntil: new Date(Date.now() + 100 * 86400000), cancelAtPeriodEnd: false })
      .where(eq(subscriptions.userId, id));
    expect((await req(s, 'POST', '/v1/regalo/riscatta', { codice: c!.codice })).json().errore).toContain('si rinnova da solo');
  });

  it('richieste non valide', async () => {
    expect((await req(null, 'POST', '/v1/regali/ordina', { nome: 'X', email: 'non-una-mail', quantita: 1 })).statusCode).toBe(400);
    expect((await req(null, 'POST', '/v1/regali/ordina', { nome: 'X', email: 'x@example.ch', quantita: 51 })).statusCode).toBe(400);
    expect((await req(null, 'POST', '/v1/regalo/riscatta', { codice: 'RG-2345-6789' })).statusCode).toBe(401);
  });
});
