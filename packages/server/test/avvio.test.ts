import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import type { Database } from '../src/db/client';
import { users } from '../src/db/schema';
import { aiutoAvvio, statoAvvio } from '../src/domain/avvio';
import { MemoryMailer } from '../src/mail/mailer';
import { andamento, testoRiepilogo } from '../src/payments/andamento';
import { MemoryBlobStore } from '../src/storage/blobs';
import { DevKeyCustody } from '../src/storage/custody';
import { createFakePasskeys, createTestDatabase } from './helpers';
import { createWorld } from './world';

let db: Database;
let close: () => Promise<void>;
let app: FastifyInstance;
const mailer = new MemoryMailer();
const appOrigin = 'http://localhost:5173';
const { utente } = createWorld(() => app, mailer);
const DAY = 24 * 3600 * 1000;

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  app = buildApp({ db, custody: new DevKeyCustody(db, new Uint8Array(32).fill(3)), appOrigin, passkeys: createFakePasskeys(), blobs: new MemoryBlobStore(), mailer, cookieSecure: false, logLevel: 'silent' });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await close();
});

const passo = (passo: string, dispositivo: string) => app.inject({ method: 'POST', url: '/v1/avvio', payload: { passo, dispositivo } });

describe('Avvio: passi anonimi e aiuto a chi si ferma', () => {
  it('conta i passi per dispositivo, senza sessione, e rifiuta valori sconosciuti', async () => {
    expect((await passo('benvenuto', 'mac-safari')).statusCode).toBe(204);
    await passo('modulo', 'mac-safari');
    await passo('passkey', 'mac-safari');
    await passo('errore', 'mac-safari');
    await passo('benvenuto', 'iphone');
    await passo('creata', 'iphone');
    expect((await passo('qualcosa', 'iphone')).statusCode).toBe(400);
    expect((await passo('benvenuto', 'tostapane')).statusCode).toBe(400);

    const s = await statoAvvio(db);
    expect(s.totali).toEqual({ benvenuto: 2, modulo: 1, passkey: 1, errore: 1, creata: 1 });
    const mac = s.perDispositivo.find((r) => r.dispositivo === 'mac-safari')!;
    expect(mac.passi.errore).toBe(1);
  });

  it('elenca chi è rimasto a metà e gli manda una sola e-mail di aiuto dopo 3 giorni', async () => {
    const now = new Date();
    const quattroGiorniFa = new Date(now.getTime() - 4 * DAY);
    // Fermo alla passkey: ha lasciato nome ed e-mail, ma nessuna passkey.
    await db.insert(users).values({ name: 'Bruno Fermo', email: 'fermo@example.ch', createdAt: quattroGiorniFa });
    // Cassaforte creata ma vuota.
    await utente('Carla Vuota', 'vuota@example.ch');
    await db.update(users).set({ createdAt: quattroGiorniFa }).where(eq(users.email, 'vuota@example.ch'));
    // Appena iscritto: troppo presto per scrivergli.
    await db.insert(users).values({ name: 'Dario Nuovo', email: 'nuovo@example.ch', createdAt: new Date(now.getTime() - DAY) });

    const s = await statoAvvio(db, now);
    const fase = (e: string) => s.aMeta.find((u) => u.email === e)?.fase;
    expect(fase('fermo@example.ch')).toBe('passkey');
    expect(fase('vuota@example.ch')).toBe('vuota');
    expect(fase('nuovo@example.ch')).toBe('passkey');

    mailer.sent.length = 0;
    expect(await aiutoAvvio(db, mailer, appOrigin, now)).toBe(2);
    const a = mailer.sent.find((m) => m.to === 'fermo@example.ch')!;
    expect(a.subject).toContain('passkey');
    expect(a.text).toContain('Chrome');
    expect(a.text).not.toMatch(/CHF|piano|paga/i);
    const b = mailer.sent.find((m) => m.to === 'vuota@example.ch')!;
    expect(b.text).toContain('Trova tutto');
    expect(mailer.sent.some((m) => m.to === 'nuovo@example.ch')).toBe(false);

    // Una sola volta.
    expect(await aiutoAvvio(db, mailer, appOrigin, new Date(now.getTime() + 3600_000))).toBe(0);
    expect((await statoAvvio(db, now)).aMeta.find((u) => u.email === 'fermo@example.ch')!.aiutoInviato).toBe(true);
  });

  it('conta le visite al sito, anche mandate come testo semplice da un altro dominio', async () => {
    const visita = (corpo: object, tipo = 'text/plain') =>
      app.inject({ method: 'POST', url: '/v1/visita', headers: { 'content-type': tipo, origin: 'https://memoriae.ch' }, payload: JSON.stringify(corpo) });
    expect((await visita({ tipo: 'ingresso', pagina: 'home', dispositivo: 'iphone' })).statusCode).toBe(204);
    await visita({ tipo: 'pagina', pagina: 'home', dispositivo: 'iphone' });
    await visita({ tipo: 'pagina', pagina: 'inizia', dispositivo: 'iphone' });
    await visita({ tipo: 'ingresso', pagina: 'professionisti', da: 'Bervini', dispositivo: 'windows' }, 'application/json');
    await visita({ tipo: 'pagina', pagina: 'professionisti', da: 'bervini', dispositivo: 'windows' });
    await visita({ tipo: 'ingresso', pagina: 'home', da: '<script>', dispositivo: 'tostapane' });
    expect((await visita({ tipo: 'ingresso', pagina: 'segreta' })).statusCode).toBe(400);
    const r = await app.inject({ method: 'POST', url: '/v1/visita', headers: { 'content-type': 'text/plain' }, payload: 'non json' });
    expect(r.statusCode).toBe(400);

    const a = await andamento(db);
    expect(a.sito.visite).toBe(3);
    expect(a.sito.pagine).toBe(3);
    expect(a.sito.perProvenienza).toEqual([
      { provenienza: 'diretto', visite: 2 },
      { provenienza: 'bervini', visite: 1 },
    ]);
    expect(a.sito.perDispositivo.find((d) => d.dispositivo === 'altro')!.visite).toBe(1);
    expect(a.sito.perPagina.find((p) => p.pagina === 'inizia')!.viste).toBe(1);
    expect(a.sito.perOra.reduce((x, y) => x + y, 0)).toBe(3);
    expect(a.sito.perGiorno[0]!.visite).toBe(3);
  });

  it('l\'andamento e il riepilogo del mattino mostrano l\'attivazione e chi si è fermato', async () => {
    const a = await andamento(db);
    expect(a.avvio.totali.benvenuto).toBe(2);
    const { text } = testoRiepilogo(a, appOrigin);
    expect(text).toContain('Attivazione negli ultimi 7 giorni');
    expect(text).toContain('Bruno Fermo');
    expect(text).not.toContain('Carla Vuota'); // la cassaforte vuota non è «a metà» nel riepilogo
  });
});
