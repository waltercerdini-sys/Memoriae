import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import type { Database } from '../src/db/client';
import { auditLog, providers } from '../src/db/schema';
import { PROVIDER_SEED, providersToRecheck, seedProviders } from '../src/db/seed-providers';
import { loadConfig } from '../src/config';
import { MemoryBlobStore } from '../src/storage/blobs';
import { DevKeyCustody } from '../src/storage/custody';
import { MemoryMailer } from '../src/mail/mailer';
import { createFakePasskeys, createTestDatabase } from './helpers';

const STRIPE = { PAYMENTS_PROVIDER: 'stripe', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', STRIPE_PRICE_ESSENZIALE: 'price_a', STRIPE_PRICE_FAMIGLIA: 'price_b', STRIPE_TAX_RATE: 'txr_x', SMTP_HOST: 'mail.infomaniak.com', SMTP_USER: 'info@memoriae.ch', SMTP_PASSWORD: 'x' };

const appFor = (db: Database) =>
  buildApp({ db, custody: new DevKeyCustody(db, new Uint8Array(32).fill(7)), appOrigin: 'http://localhost:5173', passkeys: createFakePasskeys(), blobs: new MemoryBlobStore(), mailer: new MemoryMailer(), cookieSecure: false, logLevel: 'silent' });

let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createTestDatabase());
  await seedProviders(db);
});

afterAll(async () => {
  await close();
});

describe('server', () => {
  it('risponde sullo stato di salute', async () => {
    const app = appFor(db);
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ stato: 'ok' });
    expect(res.headers['cache-control']).toBe('no-store');
    await app.close();
  });

  it('pubblica il catalogo fornitori', async () => {
    const app = appFor(db);
    const res = await app.inject({ method: 'GET', url: '/v1/fornitori' });
    const body = res.json() as { fornitori: { slug: string; verificatoIl: string | null; verifica: string; fonte: string | null }[] };
    expect(body.fornitori).toHaveLength(PROVIDER_SEED.length);
    const apple = body.fornitori.find((f) => f.slug === 'apple')!;
    expect(apple.verifica).toBe('verificato');
    expect(apple.verificatoIl).toMatch(/^2026-11-12/);
    expect(body.fornitori.find((f) => f.slug === 'infomaniak')!.verifica).toBe('da-verificare');
    await app.close();
  });

  it('il catalogo è coerente: ogni voce verificata ha fonte e data, nessun doppione', () => {
    expect(new Set(PROVIDER_SEED.map((p) => p.slug)).size).toBe(PROVIDER_SEED.length);
    for (const p of PROVIDER_SEED) {
      expect(p.heirSteps.length, p.slug).toBeGreaterThan(0);
      if (p.verification !== 'da-verificare') {
        expect(p.sourceUrl, p.slug).toMatch(/^https:\/\//);
        expect(p.verifiedAt, p.slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      } else {
        expect(p.verifiedAt, p.slug).toBeUndefined();
        expect(p.note, p.slug).toBeTruthy();
      }
    }
    // Tra 6 mesi le voci verificate oggi andranno ricontrollate.
    expect(providersToRecheck(new Date('2026-12-01')).every((p) => p.verification === 'da-verificare')).toBe(true);
    expect(providersToRecheck(new Date('2027-06-01'))).toHaveLength(PROVIDER_SEED.length);
  });
});

describe('database', () => {
  it('il catalogo si può ricaricare senza doppioni', async () => {
    await seedProviders(db);
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(providers);
    expect(row!.n).toBe(PROVIDER_SEED.length);
  });

  it('il registro eventi non si può modificare né cancellare', async () => {
    await db.insert(auditLog).values({ actor: 'test', action: 'prova' });
    await expect(db.execute(sql`update audit_log set action = 'altro'`)).rejects.toThrow();
    await expect(db.execute(sql`delete from audit_log`)).rejects.toThrow();
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(auditLog);
    expect(row!.n).toBe(1);
  });
});

describe('configurazione', () => {
  it('si ferma se manca il database', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
  });

  it('usa valori predefiniti sensati', () => {
    const c = loadConfig({ DATABASE_URL: 'postgres://x' });
    expect(c.PORT).toBe(3000);
    expect(c.NODE_ENV).toBe('development');
    expect(c.COOKIE_SECURE).toBe(false);
    expect(c.WEBAUTHN_ORIGINS).toEqual(['http://localhost:5173']);
  });

  it('in produzione impone cookie sicuri', () => {
    expect(loadConfig({ DATABASE_URL: 'postgres://x', NODE_ENV: 'production', OPERATOR_EMAILS: 'op@memoriae.ch', ...STRIPE }).COOKIE_SECURE).toBe(true);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x', NODE_ENV: 'production', ...STRIPE })).toThrow(/operatori/);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x', NODE_ENV: 'production', OPERATOR_EMAILS: 'op@memoriae.ch' })).toThrow(/pagamenti di prova/);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x', PAYMENTS_PROVIDER: 'stripe' })).toThrow(/STRIPE_SECRET_KEY/);
    // Prima dell'attivazione di Stripe: produzione senza pagamenti («disponibile a breve»).
    expect(
      loadConfig({ DATABASE_URL: 'postgres://x', NODE_ENV: 'production', OPERATOR_EMAILS: 'op@memoriae.ch', PAYMENTS_PROVIDER: 'in-arrivo', SMTP_HOST: 'smtp', SMTP_USER: 'u', SMTP_PASSWORD: 'p' }).PAYMENTS_PROVIDER,
    ).toBe('in-arrivo');
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x', NODE_ENV: 'production', OPERATOR_EMAILS: 'op@memoriae.ch', ATTESA_PROVA_SECONDI: '60', ...STRIPE })).toThrow(/attesa/);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x', NODE_ENV: 'production', COOKIE_SECURE: 'false' })).toThrow(/HTTPS/);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x', NODE_ENV: 'production', OPERATOR_EMAILS: 'op@memoriae.ch', ...STRIPE, SMTP_HOST: '' })).toThrow(/invio e-mail/);
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x', SMTP_HOST: 'mail.infomaniak.com' })).toThrow(/SMTP_USER/);
    expect(loadConfig({ DATABASE_URL: 'postgres://x' }).SMTP_PORT).toBe(465);
  });
});
