import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import type { Database } from '../src/db/client';
import { subscriptions, users } from '../src/db/schema';
import { MemoryMailer } from '../src/mail/mailer';
import { andamento, oraSvizzera, riepilogoOperatori } from '../src/payments/andamento';
import { MemoryBlobStore } from '../src/storage/blobs';
import { DevKeyCustody } from '../src/storage/custody';
import { createFakePasskeys, createTestDatabase } from './helpers';
import { createWorld } from './world';

let db: Database;
let close: () => Promise<void>;
let app: FastifyInstance;
const mailer = new MemoryMailer();
const { utente } = createWorld(() => app, mailer);
const DAY = 24 * 3600 * 1000;

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  app = buildApp({
    db,
    custody: new DevKeyCustody(db, new Uint8Array(32).fill(7)),
    appOrigin: 'http://localhost:5173',
    passkeys: createFakePasskeys(),
    blobs: new MemoryBlobStore(),
    mailer,
    cookieSecure: false,
    logLevel: 'silent',
    activation: { operatori: ['op.and@example.ch'], chiaveDocumenti: new Uint8Array(32).fill(1) },
  });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await close();
});

async function cliente(nome: string, giorniFa: number, sub?: Partial<typeof subscriptions.$inferInsert>, da?: string) {
  const now = Date.now();
  const [u] = await db
    .insert(users)
    .values({ name: nome, email: `${nome.toLowerCase().replace(/ /g, '.')}@example.ch`, createdAt: new Date(now - giorniFa * DAY), source: da ?? null })
    .returning();
  await db.insert(subscriptions).values({ userId: u!.id, trialEndsAt: new Date(now + (30 - giorniFa) * DAY), ...sub });
  return u!;
}

describe('andamento commerciale per l\'operatore', () => {
  it('conta iscritti e piani, elenca prove in scadenza e rinnovi', async () => {
    const now = Date.now();
    await cliente('Nuova Oggi', 0, undefined, 'amici-walter');
    await cliente('Prova Quasi Finita', 26);
    await cliente('Essenziale Rinnovo', 300, { plan: 'essenziale', status: 'attivo', paidUntil: new Date(now + 10 * DAY) });
    await cliente('Famiglia Disdetta', 200, { plan: 'famiglia', status: 'attivo', cancelAtPeriodEnd: true, paidUntil: new Date(now + 100 * DAY) });
    await cliente('Per Sempre', 40, { plan: 'vita', status: 'attivo', paidUntil: new Date('2999-12-31') });
    await cliente('In Grazia', 70);

    const a = await andamento(db);
    expect(a.iscritti.totale).toBe(6);
    expect(a.iscritti.settimana).toBe(1);
    expect(a.piani).toMatchObject({ prova: 2, essenziale: 1, famiglia: 1, vita: 1, grazia: 1, disdetti: 1 });
    expect(a.valore).toEqual({ ricorrenteAnnuoChf: 59, vitaChf: 899 });
    expect(a.proveInScadenza.map((c) => c.nome)).toEqual(['Prova Quasi Finita']);
    expect(a.rinnovi.map((c) => c.nome)).toEqual(['Essenziale Rinnovo']);
    expect(a.inGrazia.map((c) => c.nome)).toEqual(['In Grazia']);
    expect(a.ultimiIscritti[0]).toMatchObject({ nome: 'Nuova Oggi', da: 'amici-walter', stato: 'prova' });

    const op = await utente('Op And', 'op.and@example.ch');
    const r = await app.inject({ method: 'GET', url: '/v1/operatore/andamento', headers: { cookie: op.session } });
    expect(r.statusCode).toBe(200);
    expect(r.json().piani.vita).toBe(1);
    const altro = await utente('Non Operatore', 'non.op@example.ch');
    expect((await app.inject({ method: 'GET', url: '/v1/operatore/andamento', headers: { cookie: altro.session } })).statusCode).toBe(403);
  });

  it('il riepilogo parte una volta al giorno, dopo le 8 ora svizzera', async () => {
    const oggi = new Date().toISOString().slice(0, 10); // i clienti di prova sono creati rispetto a oggi
    const presto = new Date(`${oggi}T06:30:00Z`); // 7:30 a Zurigo (in inverno)
    const dopo = new Date(`${oggi}T07:15:00Z`); // 8:15 a Zurigo
    expect(oraSvizzera(new Date('2026-12-07T06:30:00Z'))).toEqual({ giorno: '2026-12-07', ora: 7 });
    const ctx = { db, mailer, appOrigin: 'https://app.memoriae.ch', operatori: ['op.and@example.ch'] };
    const prima = mailer.sent.length;
    expect(await riepilogoOperatori(ctx, presto)).toBe(0);
    expect(await riepilogoOperatori(ctx, dopo)).toBe(1);
    expect(await riepilogoOperatori(ctx, new Date(dopo.getTime() + 3600_000))).toBe(0);
    const mail = mailer.sent.slice(prima);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.subject).toContain('andamento');
    expect(mail[0]!.text).toContain('Prova Quasi Finita');
    expect(mail[0]!.text).toContain('https://app.memoriae.ch/?operatore');
  });
});
