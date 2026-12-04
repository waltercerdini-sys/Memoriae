import { createRequire } from 'node:module';
const require = createRequire('/home/claude/memoriae/package.json');
const { chromium } = require('playwright');
const OUT = '/home/claude/video/cattura';
const BASE = 'http://localhost:5173';
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 760 }, deviceScaleFactor: 3 });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('WebAuthn.enable');
await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true } });
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` });
// Ritaglio di un elemento con un margine, per comporre il video.
async function crop(loc, n, m = 12) {
  await loc.scrollIntoViewIfNeeded();
  const bb = await loc.boundingBox();
  await page.screenshot({ path: `${OUT}/${n}.png`, clip: { x: Math.max(0, bb.x - m), y: Math.max(0, bb.y - m), width: Math.min(390, bb.width + 2 * m), height: bb.height + 2 * m } });
}
await page.goto(BASE);
await page.getByRole('button', { name: 'Crea la tua cassaforte' }).click();
await page.getByLabel('Nome e cognome').fill('Laura Bernasconi');
await page.getByLabel('E-mail').fill(`laura+${Date.now()}@example.ch`);
await page.getByRole('button', { name: 'Continua' }).click();
await page.getByLabel('Ho stampato o scritto il codice').check();
await page.getByRole('button', { name: 'Vai alla cassaforte' }).click();
await page.getByRole('heading', { name: /La cassaforte di/ }).waitFor();
// Prima i figli, poi le voci: così ogni voce può andare a loro.
await page.getByRole('tab', { name: 'Persone' }).click();
for (const nome of ['Martina (figlia)', 'Matteo (figlio)']) {
  await page.getByRole('button', { name: 'Aggiungi una persona' }).click();
  await page.getByRole('radio', { name: /^Destinatario/ }).check();
  await page.getByLabel('Nome', { exact: true }).fill(nome);
  await page.getByRole('button', { name: 'Salva' }).click();
  await page.getByText(nome).first().waitFor();
}
await page.waitForTimeout(400);
await crop(page.locator('ul.voci', { hasText: 'Matteo' }).first(), 'g1');
await page.getByRole('tab', { name: 'Voci' }).click();

await page.getByRole('button', { name: 'Trova tutto' }).click();
await page.getByRole('button', { name: /Scegli da un elenco/ }).click();
await page.getByRole('heading', { name: 'Quali servizi usi?' }).waitFor();
for (const r of [/^PostFinance/, /^Swisscom/, /^Google/]) {
  const el = page.getByLabel(r).first();
  await el.evaluate((n) => { const d = n.closest('details'); if (d) d.open = true; });
  await el.check();
}
await page.getByRole('button', { name: /Aggiungi 3 voci/ }).click();
await page.getByRole('button', { name: /Google/ }).first().waitFor();
const tutte = async () => { const t = page.getByRole('button', { name: /^Tutte/ }); if (await t.count()) await t.click(); };
await tutte();
await page.waitForTimeout(500);
await crop(page.locator('ul.voci').first(), 'v0');
const nomi = [/PostFinance/, /Swisscom/, /Google/];
for (let i = 0; i < nomi.length; i++) {
  await page.locator('ul.voci button.voce', { hasText: nomi[i] }).first().click();
  // PostFinance a tutti e due, Swisscom a Matteo, Google a Martina.
  for (const chi of i === 0 ? [/Martina/, /Matteo/] : i === 1 ? [/Matteo/] : [/Martina/]) {
    await page.getByRole('checkbox', { name: chi }).first().check();
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(700);
  await page.getByLabel("Cosa fare dell'account").selectOption({ index: i === 1 ? 2 : 1 });
  await page.waitForTimeout(700);
  const fatto = page.getByLabel('Fatto: ho impostato questa funzione');
  if (await fatto.count()) { await fatto.first().check(); await page.waitForTimeout(800); }
  const gruppo = page.getByLabel(/Gestione account inattivo/).first();
  if (await gruppo.count()) {
    await gruppo.getByLabel('Nome e cognome').fill('Martina Bernasconi');
    const em = gruppo.getByLabel(/E-mail/);
    if (await em.count()) await em.first().fill('martina.bernasconi@bluewin.ch');
    await gruppo.getByRole('button', { name: 'Aggiungi', exact: true }).click();
    await gruppo.getByRole('listitem').filter({ hasText: 'Martina Bernasconi' }).waitFor();
    await page.waitForTimeout(800);
  }
  await page.getByRole('button', { name: "Torna all'elenco", exact: true }).click();
  await tutte();
  await page.waitForTimeout(600);
  await crop(page.locator('ul.voci').first(), `v${i + 1}`);
}
await page.getByRole('tab', { name: 'Ricordi' }).click();
await page.getByRole('button', { name: '✉ Scrivi una lettera' }).click();
await page.getByRole('checkbox', { name: /Martina/ }).check();
await page.getByRole('checkbox', { name: /Matteo/ }).check();
await page.getByRole('radio', { name: /Appena possibile/ }).check();
await page.getByLabel('Titolo').fill('Per Martina e Matteo');
await page.getByLabel('La lettera').fill('Cari Martina e Matteo,\n\nnella cassaforte trovi tutto quello che serve: i conti, le foto delle vacanze in Engadina e le istruzioni per la casa.\n\nVi voglio bene,\nla mamma');
await page.waitForTimeout(300);
{
  const t = await page.getByText('Titolo', { exact: true }).boundingBox();
  await page.getByLabel('La lettera').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 200));
  const a = await page.getByText('Titolo', { exact: true }).boundingBox();
  const z = await page.getByLabel('La lettera').boundingBox();
  await page.screenshot({ path: `${OUT}/l1.png`, clip: { x: 0, y: a.y - 12, width: 390, height: z.y + z.height - a.y + 24 } });
}
await page.getByRole('button', { name: 'Chiudi la lettera nella cassaforte' }).click();
await page.getByText('Lettera chiusa nella cassaforte').waitFor();
await page.waitForTimeout(400);
await crop(page.locator('li', { hasText: 'Per Martina e Matteo' }).first(), 'l2');
await b.close();
console.log('ok');
