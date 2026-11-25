import { encryptItem, utf8 } from '@memoriae/crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import type { Database } from '../src/db/client';
import { items, persons, subscriptions } from '../src/db/schema';
import { runJobs } from '../src/jobs/scheduler';
import { MemoryMailer } from '../src/mail/mailer';
import { avvisoDovuto } from '../src/payments/grazia';
import { descriviContenuto, ensureSubscription } from '../src/payments/subscriptions';
import { MemoryBlobStore } from '../src/storage/blobs';
import { DevKeyCustody } from '../src/storage/custody';
import { createFakePasskeys, createTestDatabase } from './helpers';
import { createWorld, type TestUser } from './world';

let db: Database;
let close: () => Promise<void>;
let app: FastifyInstance;
const mailer = new MemoryMailer();
const appOrigin = 'http://localhost:5173';
const blobs = new MemoryBlobStore();
let custody: DevKeyCustody;
const { utente, inviteToken } = createWorld(() => app, mailer);
const DAY = 24 * 3600 * 1000;

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  custody = new DevKeyCustody(db, new Uint8Array(32).fill(7));
  app = buildApp({ db, custody, appOrigin, passkeys: createFakePasskeys(), blobs, mailer, cookieSecure: false, logLevel: 'silent' });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await close();
});

const req = (u: TestUser | null, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: u ? { cookie: u.session } : {}, payload: payload as never });

async function voce(u: TestUser, tipo = 'account') {
  const id = randomUUID();
  const { item } = await encryptItem(u.vaultKey, id, utf8('{"titolo":"x"}'));
  return req(u, 'POST', '/v1/cassaforte/voci', { id, tipo, emergenza: false, chiaveVoceCifrata: item.wrappedItemKey, contenuto: item.content });
}
const userId = async (u: TestUser) => (await req(u, 'GET', '/v1/io')).json().utente.id as string;

/** Intestatario con una voce e una persona di fiducia che ha accettato. */
async function coppia(n: string) {
  const owner = await utente(`Rita ${n}`, `rita.${n}@example.ch`);
  const fid = await utente(`Franco ${n}`, `franco.${n}@example.ch`);
  await voce(owner);
  const pid = randomUUID();
  await req(owner, 'POST', '/v1/cassaforte/persone', { id: pid, ruolo: 'fiduciario', nome: `Franco ${n}`, email: fid.email });
  await req(owner, 'POST', `/v1/cassaforte/persone/${pid}/invito`);
  expect((await req(fid, 'POST', '/v1/inviti/accetta', { token: inviteToken(fid.email) })).statusCode).toBe(200);
  const id = await userId(owner);
  await ensureSubscription(db, id);
  const [s] = await db.select().from(subscriptions).where(eq(subscriptions.userId, id));
  return { owner, fid, id, fine: s!.trialEndsAt };
}

describe('dopo la scadenza: 90 giorni di grazia, poi 12 mesi e lo svuotamento', () => {
  it('testi e calendario degli avvisi', () => {
    expect(descriviContenuto({ voci: 14, persone: 2, lettere: 1 })).toBe('14 voci, 2 persone e una lettera');
    expect(descriviContenuto({ voci: 1, persone: 0, lettere: 0 })).toBe('una voce');
    expect([0, 29, 30, 59, 60, 84, 85, 89].map(avvisoDovuto)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it('pagare durante la prova non fa perdere i giorni gratuiti', async () => {
    const u = await utente('Paola Presto', 'paola.g@example.ch');
    const prova = (await req(u, 'GET', '/v1/abbonamento')).json();
    const url = (await req(u, 'POST', '/v1/abbonamento/checkout', { piano: 'essenziale' })).json().url as string;
    const id = new URL(url).searchParams.get('pagamento')!;
    expect((await req(u, 'POST', `/v1/pagamenti/prova/${id}/paga`)).statusCode).toBe(200);
    const st = (await req(u, 'GET', '/v1/abbonamento')).json();
    expect(st.stato).toBe('attivo');
    const atteso = new Date(prova.provaFinoAl);
    atteso.setFullYear(atteso.getFullYear() + 1);
    expect(Math.abs(new Date(st.validoFinoAl).getTime() - atteso.getTime())).toBeLessThan(5000);
  });

  it('avvisi all\'intestatario, poi alle persone di fiducia; aperture bloccate dopo 90 giorni', async () => {
    const { owner, fid, fine } = await coppia('a');
    const jobs = (giorni: number) => runJobs({ db, mailer, appOrigin }, new Date(fine.getTime() + giorni * DAY + 3600 * 1000));
    const aRita = (re: RegExp) => mailer.sent.filter((m) => m.to === owner.email && re.test(m.subject)).length;
    const aFranco = (re: RegExp) => mailer.sent.filter((m) => m.to === fid.email && re.test(m.subject)).length;

    await jobs(0);
    await jobs(1);
    expect(aRita(/prova gratuita è finita/)).toBe(1);
    await jobs(30);
    await jobs(60);
    await jobs(85);
    await jobs(86);
    expect(aRita(/resta attiva fino al/)).toBe(3);
    // Rita non è più entrata dopo la scadenza: al giorno 60 Franco viene avvisato, una volta sola.
    expect(aFranco(/scade il/)).toBe(1);
    expect(mailer.sent.find((m) => m.to === fid.email && /scade il/.test(m.subject))!.text).toContain('?rinnova=');

    // La persona di fiducia vede che può rinnovare.
    await db.update(subscriptions).set({ trialEndsAt: new Date(Date.now() - 10 * DAY) }).where(eq(subscriptions.userId, await userId(owner)));
    const fiducia = (await req(fid, 'GET', '/v1/fiducia')).json().cassaforti[0];
    expect(fiducia.protezione.stato).toBe('grazia');

    // Dopo i 90 giorni: nessuna nuova apertura.
    await db.update(subscriptions).set({ trialEndsAt: new Date(Date.now() - 91 * DAY) }).where(eq(subscriptions.userId, await userId(owner)));
    const r = await req(fid, 'POST', `/v1/fiducia/${owner.vaultId}/richieste`, { ambito: 'decesso', motivo: 'È mancata la settimana scorsa.' });
    expect(r.statusCode).toBe(402);
    expect(r.json().codice).toBe('protezione-scaduta');
  });

  it('la persona di fiducia rinnova al posto dell\'intestatario', async () => {
    const { owner, fid, id } = await coppia('b');
    await db.update(subscriptions).set({ trialEndsAt: new Date(Date.now() - 40 * DAY) }).where(eq(subscriptions.userId, id));
    expect((await req(owner, 'GET', '/v1/abbonamento')).json().stato).toBe('grazia');
    const estraneo = await utente('Ugo Estraneo', 'ugo.g@example.ch');
    expect((await req(estraneo, 'POST', `/v1/fiducia/${owner.vaultId}/rinnova`, { piano: 'essenziale' })).statusCode).toBe(403);
    const url = (await req(fid, 'POST', `/v1/fiducia/${owner.vaultId}/rinnova`, { piano: 'essenziale' })).json().url as string;
    const pag = new URL(url).searchParams.get('pagamento')!;
    expect((await req(fid, 'GET', `/v1/pagamenti/prova/${pag}`)).json().per).toBe('Rita b');
    expect((await req(fid, 'POST', `/v1/pagamenti/prova/${pag}/paga`)).statusCode).toBe(200);
    expect((await req(owner, 'GET', '/v1/abbonamento')).json()).toMatchObject({ stato: 'attivo', puoScrivere: true });
    expect((await req(fid, 'GET', '/v1/fiducia')).json().cassaforti[0].protezione).toBeNull();
  });

  it('12 mesi dopo la grazia: preavviso a tutti, poi la cassaforte viene svuotata', async () => {
    const { owner, fid, id, fine } = await coppia('c');
    const pulizia = { blobs, custody };
    const giorno = (g: number) => new Date(fine.getTime() + g * DAY + 3600 * 1000);
    const jobs = (g: number) => runJobs({ db, mailer, appOrigin, pulizia }, giorno(g));
    await jobs(0);
    await jobs(90 + 365 - 31);
    expect(mailer.sent.some((m) => m.to === owner.email && /verrà cancellata/.test(m.subject))).toBe(false);
    await jobs(90 + 365 - 30);
    expect(mailer.sent.filter((m) => m.to === owner.email && /verrà cancellata/.test(m.subject)).length).toBe(1);
    expect(mailer.sent.filter((m) => m.to === fid.email && /verrà cancellata/.test(m.subject)).length).toBe(1);
    await jobs(90 + 365 - 1);
    expect((await db.select().from(items).where(eq(items.vaultId, owner.vaultId))).length).toBe(1);
    await jobs(90 + 365);
    expect((await db.select().from(items).where(eq(items.vaultId, owner.vaultId))).length).toBe(0);
    expect((await db.select().from(persons).where(eq(persons.vaultId, owner.vaultId))).length).toBe(0);
    const [s] = await db.select().from(subscriptions).where(eq(subscriptions.userId, id));
    expect(s!.vaultDeletedAt).not.toBeNull();
    // L'account resta: Rita può ancora entrare e, se vuole, ricominciare.
    expect((await req(owner, 'GET', '/v1/cassaforte')).statusCode).toBe(200);
  });

  it('nessun avviso a chi ha una cassaforte vuota', async () => {
    const u = await utente('Vera Vuota', 'vera.g@example.ch');
    const id = await userId(u);
    const s = await ensureSubscription(db, id);
    await runJobs({ db, mailer, appOrigin }, new Date(s.trialEndsAt.getTime() - 5 * DAY));
    await runJobs({ db, mailer, appOrigin }, new Date(s.trialEndsAt.getTime() + DAY));
    expect(mailer.sent.filter((m) => m.to === u.email && /prova/.test(m.subject)).length).toBe(0);
  });
});
