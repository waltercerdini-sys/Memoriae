// MEMORIAE in regalo: una fiduciaria compra due regali senza cassaforte, una cliente lo attiva creando la sua.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const { chromium } = createRequire(process.cwd() + '/package.json')('playwright');
const OUT = process.argv[2] ?? '/tmp/e2e';
mkdirSync(OUT, { recursive: true });
const APP = 'http://localhost:5173';
const step = (s) => console.log('  •', s);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: APP });
const page = await ctx.newPage();
await page.goto(`${APP}/regala`);
await page.getByRole('heading', { name: 'Regala MEMORIAE' }).waitFor();
await page.getByLabel('Il tuo nome (o quello dello studio)').fill('Fiduciaria Ceresio SA');
await page.getByLabel('La tua e-mail (qui ricevi i codici)').fill('studio@example.ch');
await page.getByLabel('Quanti regali?').fill('2');
await page.getByText('Totale: CHF 118').waitFor();
await page.screenshot({ path: join(OUT, 'regalo-01-acquisto.png'), fullPage: true });
await page.getByRole('button', { name: 'Continua con il pagamento' }).click();
await page.getByRole('button', { name: 'Paga (prova)' }).click();
await page.getByRole('heading', { name: 'Grazie: ecco i tuoi 2 regali' }).waitFor();
const codici = await page.locator('.codici-regalo .codice-regalo').allInnerTexts();
if (codici.length !== 2) throw new Error(`codici: ${codici}`);
await page.screenshot({ path: join(OUT, 'regalo-02-codici.png'), fullPage: true });
step('la fiduciaria compra 2 regali senza cassaforte e vede i codici');

// La cliente riceve il collegamento e crea la sua cassaforte.
const c2 = await browser.newContext({ viewport: { width: 430, height: 900 } });
const p2 = await c2.newPage();
const cdp = await c2.newCDPSession(p2);
await cdp.send('WebAuthn.enable');
await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true } });
await p2.goto(`${APP}/?regalo=${codici[0]}`);
await p2.getByText('Hai ricevuto MEMORIAE in regalo.').waitFor();
await p2.screenshot({ path: join(OUT, 'regalo-03-benvenuto.png'), fullPage: true });
await p2.getByRole('button', { name: 'Crea la tua cassaforte' }).click();
await p2.getByLabel('Nome e cognome').fill('Elsa Regalata');
await p2.getByLabel('E-mail').fill(`elsa${Date.now()}@example.ch`);
await p2.getByRole('button', { name: 'Continua' }).click();
await p2.getByLabel('Ho stampato o scritto il codice').check();
await p2.getByRole('button', { name: 'Vai alla cassaforte' }).click();
await p2.getByText('Il tuo regalo è attivo', { exact: false }).waitFor();
await p2.waitForTimeout(1500);
if (await p2.getByText('non si è attivato', { exact: false }).count()) throw new Error('doppia attivazione');
await p2.screenshot({ path: join(OUT, 'regalo-04-attivo.png'), fullPage: true });
step('la cliente crea la cassaforte dal collegamento e il regalo si attiva da solo');

// Lo stesso codice non vale due volte; il secondo si scrive a mano nella pagina del piano.
const c3 = await browser.newContext({ viewport: { width: 430, height: 900 } });
const p3 = await c3.newPage();
const cdp3 = await c3.newCDPSession(p3);
await cdp3.send('WebAuthn.enable');
await cdp3.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true } });
await p3.goto(APP);
await p3.getByRole('button', { name: 'Crea la tua cassaforte' }).click();
await p3.getByLabel('Nome e cognome').fill('Bruno Manuale');
await p3.getByLabel('E-mail').fill(`bruno${Date.now()}@example.ch`);
await p3.getByRole('button', { name: 'Continua' }).click();
await p3.getByLabel('Ho stampato o scritto il codice').check();
await p3.getByRole('button', { name: 'Vai alla cassaforte' }).click();
await p3.getByRole('button', { name: 'Attiva MEMORIAE' }).first().click();
await p3.getByRole('button', { name: 'Hai un codice regalo?' }).click();
await p3.getByLabel('Codice regalo').fill(codici[0]);
await p3.getByRole('button', { name: 'Attiva il regalo' }).click();
await p3.getByText('già stato usato').waitFor();
await p3.getByLabel('Codice regalo').fill(codici[1].toLowerCase());
await p3.getByRole('button', { name: 'Attiva il regalo' }).click();
await p3.getByText('Regalo attivato', { exact: false }).waitFor();
step('un codice vale una volta sola; il secondo si attiva scrivendolo a mano');

await browser.close();
console.log('Regalo: prova superata');
