import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { MemoryMailer } from '../src/mail/mailer';
import { MemoryBlobStore } from '../src/storage/blobs';
import { DevKeyCustody } from '../src/storage/custody';
import { createFakePasskeys, createTestDatabase } from './helpers';
import { createWorld } from './world';

let close: () => Promise<void>;
let app: FastifyInstance;
const mailer = new MemoryMailer();
const { utente } = createWorld(() => app, mailer);

beforeAll(async () => {
  const t = await createTestDatabase();
  close = t.close;
  app = buildApp({
    db: t.db,
    custody: new DevKeyCustody(t.db, new Uint8Array(32).fill(5)),
    appOrigin: 'http://localhost:5173',
    passkeys: createFakePasskeys(),
    blobs: new MemoryBlobStore(),
    mailer,
    cookieSecure: false,
    logLevel: 'silent',
    activation: { operatori: ['op.prov@example.ch'], chiaveDocumenti: new Uint8Array(32).fill(1) },
  });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await close();
});

describe('collegamento personale delle fiduciarie (?da=…)', () => {
  it('si salva alla registrazione e si conta per l\'operatore; valori strani ignorati', async () => {
    for (const [nome, da] of [['A Uno', 'rossi'], ['B Due', 'Rossi'], ['C Tre', 'bianchi'], ['D Quattro', '<script>']] as const) {
      const r = await app.inject({ method: 'POST', url: '/v1/registrazione/opzioni', payload: { nome, email: `${nome.replace(' ', '.').toLowerCase()}@example.ch`, provenienza: da } });
      expect(r.statusCode).toBe(200);
    }
    const op = await utente('Op Prov', 'op.prov@example.ch');
    const r = await app.inject({ method: 'GET', url: '/v1/operatore/provenienze', headers: { cookie: op.session } });
    expect(r.json().provenienze).toEqual([
      expect.objectContaining({ da: 'rossi', iscritti: 2 }),
      expect.objectContaining({ da: 'bianchi', iscritti: 1 }),
    ]);
  });
});
