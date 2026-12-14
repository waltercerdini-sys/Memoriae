import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import type { Database } from '../src/db/client';
import { MemoryMailer } from '../src/mail/mailer';
import { andamento } from '../src/payments/andamento';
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

type Ordine = { id: string; studio: string; chf: number; fatturaPagataIl: string | null; codici: { codice: string; usatoIl: string | null; bloccatoIl: string | null }[] };
const elenco = async (op: TestUser) => (await req(op, 'GET', '/v1/operatore/regali')).json() as { chfCadauno: number; ordini: Ordine[] };

describe('Regali su fattura', () => {
  it('l\'operatore registra l\'ordine di uno studio: codici validi subito, e-mail allo studio', async () => {
    const op = await utente('Operatore', 'rf1@example.ch');
    const r = await req(op, 'POST', '/v1/operatore/regali', { studio: 'Fiduciaria Esempio SA', email: 'Info@Esempio.ch', quantita: 3, nota: 'Fattura 2026-01', mandaEmail: true });
    expect(r.statusCode).toBe(200);
    const { codici } = r.json() as { codici: string[] };
    expect(codici).toHaveLength(3);
    const mail = mailer.sent.find((m) => m.to === 'info@esempio.ch')!;
    expect(mail.subject).toContain('3 codici');
    for (const c of codici) expect(mail.text).toContain(c);
    expect(mail.text).toContain('fattura');

    const e = await elenco(op);
    expect(e.ordini[0]).toMatchObject({ studio: 'Fiduciaria Esempio SA', chf: 3 * e.chfCadauno, fatturaPagataIl: null });

    // Il codice vale subito, anche con la fattura non ancora pagata.
    const cliente = await utente('Cliente dello studio', 'rf2@example.ch');
    const a = await req(cliente, 'POST', '/v1/regalo/riscatta', { codice: codici[0] });
    expect(a.statusCode).toBe(200);
    expect((await elenco(op)).ordini[0]!.codici.find((c) => c.codice === codici[0])!.usatoIl).not.toBeNull();

    // Fattura non pagata: l'incasso non conta ancora, resta «da incassare».
    let and1 = await andamento(db);
    expect(and1.regali.daIncassareChf).toBe(3 * e.chfCadauno);
    expect(and1.regali.incassoChf).toBe(0);
    expect((await req(op, 'POST', `/v1/operatore/regali/${e.ordini[0]!.id}/pagato`, { pagato: true })).statusCode).toBe(200);
    and1 = await andamento(db);
    expect(and1.regali.daIncassareChf).toBe(0);
    expect(and1.regali.incassoChf).toBe(3 * e.chfCadauno);
  });

  it('i codici non usati si bloccano e si sbloccano; quelli usati restano', async () => {
    const op = await utente('Operatore due', 'rf3@example.ch');
    const r = await req(op, 'POST', '/v1/operatore/regali', { studio: 'Studio Ritardo', email: 'ritardo@example.ch', quantita: 2 });
    const { id, codici } = r.json() as { id: string; codici: string[] };
    expect(mailer.sent.some((m) => m.to === 'ritardo@example.ch')).toBe(false);
    const u1 = await utente('Primo cliente', 'rf4@example.ch');
    expect((await req(u1, 'POST', '/v1/regalo/riscatta', { codice: codici[0] })).statusCode).toBe(200);

    const b = await req(op, 'POST', `/v1/operatore/regali/${id}/blocca`, { bloccato: true });
    expect(b.json()).toMatchObject({ cambiati: 1 });
    const u2 = await utente('Secondo cliente', 'rf5@example.ch');
    const no = await req(u2, 'POST', '/v1/regalo/riscatta', { codice: codici[1] });
    expect(no.statusCode).toBe(400);
    expect(no.json().errore).toContain('non è più valido');

    await req(op, 'POST', `/v1/operatore/regali/${id}/blocca`, { bloccato: false, codici: [codici[1]] });
    expect((await req(u2, 'POST', '/v1/regalo/riscatta', { codice: codici[1] })).statusCode).toBe(200);
  });

  it('rimanda allo studio solo i codici ancora validi', async () => {
    const op = await utente('Operatore tre', 'rf6@example.ch');
    const { id, codici } = (await req(op, 'POST', '/v1/operatore/regali', { studio: 'Studio Rimando', email: 'rimando@example.ch', quantita: 2 })).json() as { id: string; codici: string[] };
    await req(op, 'POST', `/v1/operatore/regali/${id}/blocca`, { bloccato: true, codici: [codici[0]] });
    const r = await req(op, 'POST', `/v1/operatore/regali/${id}/manda`);
    expect(r.json()).toMatchObject({ mandati: 1 });
    const mail = mailer.sent.filter((m) => m.to === 'rimando@example.ch').at(-1)!;
    expect(mail.text).toContain(codici[1]);
    expect(mail.text).not.toContain(codici[0]);
  });

  it('senza accesso: niente', async () => {
    expect((await req(null, 'GET', '/v1/operatore/regali')).statusCode).toBe(401);
  });
});
