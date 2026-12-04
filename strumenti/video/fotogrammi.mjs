// Fotogrammi fermi del video: didascalia + schermata vera dell'app in un «telefono».
// Uso: node fotogrammi.mjs  → fotogrammi/{orizz,vert}/<nome>.jpg
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire('/home/claude/memoriae/package.json');
const { chromium } = require('playwright');

const F = 'file:///home/claude/memoriae/node_modules/@fontsource';
const C = 'file:///home/claude/video/cattura';

const scene = [
  // id, didascalia, titolo nel telefono, immagine (o null), tipo
  { id: 'a0', dida: "Scrivi cosa lasci:<br>conti, abbonamenti, e&#8209;mail.<span class='nota'>Oppure lascia che MEMORIAE li trovi da sé, tra le password salvate sul telefono o sul computer.</span>", sez: 'Voci', img: 'v0' },
  { id: 'a1', dida: "Scrivi cosa lasci:<br>conti, abbonamenti, e&#8209;mail.<span class='nota'>Oppure lascia che MEMORIAE li trovi da sé, tra le password salvate sul telefono o sul computer.</span>", sez: 'Voci', img: 'v1' },
  { id: 'a2', dida: "Scrivi cosa lasci:<br>conti, abbonamenti, e&#8209;mail.<span class='nota'>Oppure lascia che MEMORIAE li trovi da sé, tra le password salvate sul telefono o sul computer.</span>", sez: 'Voci', img: 'v2' },
  { id: 'a3', dida: "Scrivi cosa lasci:<br>conti, abbonamenti, e&#8209;mail.<span class='nota'>Oppure lascia che MEMORIAE li trovi da sé, tra le password salvate sul telefono o sul computer.</span>", sez: 'Voci', img: 'v3' },
  { id: 'b0', dida: 'Scegli di chi fidarti.', sez: 'Persone', img: null },
  { id: 'b1', dida: 'Scegli di chi fidarti.', sez: 'Persone', img: 'g1' },
  { id: 'c0', dida: 'Lascia due parole<br>a chi resta.', sez: 'Ricordi', img: 'l1' },
  { id: 'c1', dida: 'Lascia due parole<br>a chi resta.', sez: 'Ricordi', img: 'l2', chiusa: true },
  { id: 'd0', fine: true },
];

const css = (v) => `
@font-face{font-family:Domine;font-weight:700;src:url(${F}/domine/files/domine-latin-700-normal.woff2)}
@font-face{font-family:Domine;font-weight:400;src:url(${F}/domine/files/domine-latin-400-normal.woff2)}
@font-face{font-family:Nunito;font-weight:400;src:url(${F}/nunito-sans/files/nunito-sans-latin-400-normal.woff2)}
@font-face{font-family:Nunito;font-weight:800;src:url(${F}/nunito-sans/files/nunito-sans-latin-800-normal.woff2)}
*{box-sizing:border-box;margin:0}
html,body{width:${v ? 1080 : 1280}px;height:${v ? 1920 : 720}px;overflow:hidden}
body{background:#f7f5ef;color:#23362f;font-family:Nunito,sans-serif;display:flex;${v ? 'flex-direction:column;align-items:center;padding:150px 80px 0;gap:90px' : 'align-items:center;gap:72px;padding:0 96px'}}
.dida{font-family:Domine,serif;font-weight:700;font-size:${v ? 76 : 50}px;line-height:1.14;letter-spacing:-.01em;${v ? 'text-align:center;min-height:270px;display:flex;flex-direction:column;justify-content:center' : 'flex:1'}}
.dida .nota{display:block;font-family:Nunito,sans-serif;font-weight:400;font-size:${v ? 34 : 21}px;line-height:1.45;letter-spacing:0;color:#2f6b57;margin-top:${v ? 34 : 22}px;max-width:${v ? 820 : 470}px${v ? ';margin-inline:auto' : ''}}
.dida small{display:block;font-family:Nunito,sans-serif;font-weight:800;font-size:${v ? 30 : 20}px;letter-spacing:.32em;color:#2f6b57;margin-bottom:${v ? 34 : 22}px}
.tel{width:${v ? 760 : 420}px;height:${v ? 1180 : 640}px;border-radius:${v ? 64 : 40}px;background:#23362f;padding:${v ? 18 : 10}px;box-shadow:0 30px 70px -30px rgba(35,54,47,.55);flex:none}
.schermo{width:100%;height:100%;border-radius:${v ? 48 : 31}px;overflow:hidden;background:#f7f5ef;display:flex;flex-direction:column}
.barra{background:#23362f;color:#cfe3d8;font-weight:800;letter-spacing:.3em;font-size:${v ? 28 : 15}px;padding:${v ? '34px 44px 26px' : '20px 24px 15px'}}
.sez{font-family:Domine,serif;font-weight:700;font-size:${v ? 50 : 27}px;padding:${v ? '34px 40px 14px' : '18px 20px 6px'}}
.cont{padding:0 ${v ? 14 : 8}px;flex:1;overflow:hidden}
.cont img{width:100%;display:block}
.vuoto{margin:${v ? '20px 30px' : '10px 14px'};border:${v ? 4 : 2}px dashed #cfd8cf;border-radius:${v ? 26 : 14}px;color:#4d5d56;font-size:${v ? 30 : 16}px;padding:${v ? 40 : 22}px;text-align:center}
.timbro{display:inline-block;margin:${v ? '30px 40px' : '14px 20px'};background:#2f6b57;color:#fff;font-weight:800;border-radius:999px;font-size:${v ? 30 : 16}px;padding:${v ? '16px 34px' : '9px 18px'}}
.fine{width:100%;height:100%;position:absolute;inset:0;background:#23362f;color:#f7f5ef;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${v ? 60 : 30}px;text-align:center;padding:0 60px}
.marchio{font-weight:800;letter-spacing:.34em;font-size:${v ? 92 : 64}px;padding-left:.34em}
.motto{font-family:Domine,serif;font-weight:700;font-size:${v ? 70 : 42}px;line-height:1.2;color:#f7f5ef}
.sito{font-weight:800;font-size:${v ? 44 : 28}px;color:#9fd0b9;letter-spacing:.04em}
.linea{width:${v ? 140 : 90}px;height:${v ? 6 : 4}px;background:#9fd0b9;border-radius:3px}
`;

function html(s, v) {
  if (s.fine) {
    return `<style>${css(v)}</style><div class="fine"><div class="marchio">MEMORIAE</div><div class="linea"></div><div class="motto">${v ? 'La tua vita digitale,<br>in ordine.<br>Per chi ami.' : 'La tua vita digitale, in ordine.<br>Per chi ami.'}</div><div class="sito">memoriae.ch</div></div>`;
  }
  const corpo = s.img
    ? `${s.chiusa ? '<div class="timbro">✓ Lettera chiusa nella cassaforte</div>' : ''}<img src="${C}/${s.img}.png">`
    : `<div class="vuoto">Qui le persone che sapranno cosa fare.</div>`;
  return `<style>${css(v)}</style><div class="dida">${s.dida}</div><div class="tel"><div class="schermo"><div class="barra">MEMORIAE</div><div class="sez">${s.sez}</div><div class="cont">${corpo}</div></div></div>`;
}

const b = await chromium.launch();
for (const v of [false, true]) {
  const dir = `/home/claude/video/fotogrammi/${v ? 'vert' : 'orizz'}`;
  mkdirSync(dir, { recursive: true });
  const p = await b.newPage({ viewport: { width: v ? 1080 : 1280, height: v ? 1920 : 720 } });
  for (const s of scene) {
    writeFileSync('/home/claude/video/tmp.html', `<!doctype html><meta charset="utf-8">${html(s, v)}`);
    await p.goto('file:///home/claude/video/tmp.html', { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: `${dir}/${s.id}.jpg`, type: 'jpeg', quality: 92 });
  }
}
await b.close();
console.log('ok');
