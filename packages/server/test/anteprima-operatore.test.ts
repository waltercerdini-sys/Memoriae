import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { MemoryMailer } from '../src/mail/mailer';
import { MemoryBlobStore } from '../src/storage/blobs';
import { DevKeyCustody } from '../src/storage/custody';
import { createFakePasskeys, createTestDatabase } from './helpers';
import { createWorld, type TestUser } from './world';

let close: () => Promise<void>;
let app: FastifyInstance;
const mailer = new MemoryMailer();
const { utente, inviteToken } = createWorld(() => app, mailer);

beforeAll(async () => {
  const t = await createTestDatabase();
  close = t.close;
  app = buildApp({
    db: t.db,
    custody: new DevKeyCustody(t.db, new Uint8Array(32).fill(9)),
    appOrigin: 'http://localhost:5173',
    passkeys: createFakePasskeys(),
    blobs: new MemoryBlobStore(),
    mailer,
    cookieSecure: false,
    logLevel: 'silent',
    activation: { operatori: ['walter.op@example.ch', 'marta.op@example.ch'], chiaveDocumenti: new Uint8Array(32).fill(1), titolareOperatore: true },
  });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await close();
});
const req = (u: TestUser, method: 'GET' | 'POST', url: string, payload?: unknown) => app.inject({ method, url, headers: { cookie: u.session }, payload: payload as never });

describe('anteprima: l\'apertura si prova in due', () => {
  it('il titolare-operatore vede e verifica la richiesta sulla sua cassaforte; chi la chiede no', async () => {
    const walter = await utente('Walter Op', 'walter.op@example.ch');
    const marta = await utente('Marta Op', 'marta.op@example.ch');
    const pid = randomUUID();
    await req(walter, 'POST', '/v1/cassaforte/persone', { id: pid, ruolo: 'fiduciario', nome: 'Marta Op', email: marta.email });
    await req(walter, 'POST', `/v1/cassaforte/persone/${pid}/invito`);
    expect((await req(marta, 'POST', '/v1/inviti/accetta', { token: inviteToken(marta.email) })).statusCode).toBe(200);
    expect((await req(marta, 'POST', `/v1/fiducia/${walter.vaultId}/richieste`, { ambito: 'emergenza', motivo: 'Prova di apertura.' })).statusCode).toBe(201);
    const casiWalter = (await req(walter, 'GET', '/v1/operatore/casi')).json().casi;
    expect(casiWalter).toHaveLength(1);
    expect((await req(marta, 'GET', '/v1/operatore/casi')).json().casi).toHaveLength(0);
  });
});
