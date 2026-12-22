// Caratteri ospitati sul nostro server: nessuna richiesta a terzi quando si apre il sito.
import '@fontsource/domine/400.css';
import '@fontsource/domine/700.css';
import '@fontsource/nunito-sans/400.css';
import '@fontsource/nunito-sans/700.css';
import './styles.css';

// Collegamento personale di una fiduciaria o di una campagna (memoriae.ch/?da=rossi):
// si porta nei pulsanti verso l'app, così l'iscrizione viene contata per chi l'ha consigliata.
const da = new URLSearchParams(window.location.search).get('da');
if (da && /^[a-z0-9-]{1,40}$/i.test(da)) {
  for (const a of document.querySelectorAll('a[href]')) {
    const url = new URL(a.href, window.location.href);
    if (url.host !== window.location.host && (url.hostname.startsWith('app.') || url.port === '5173')) {
      url.searchParams.set('da', da.toLowerCase());
      a.href = url.toString();
    }
  }
  for (const a of document.querySelectorAll('a[href$=".html"], a[href^="./"], a[href^="#"]')) {
    const url = new URL(a.href, window.location.href);
    if (url.host === window.location.host && !url.hash) {
      url.searchParams.set('da', da.toLowerCase());
      a.href = url.toString();
    }
  }
}

// Video di 15 secondi: chi ha chiesto meno animazioni lo avvia da sé.
try {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const v of document.querySelectorAll('video.video-memoriae')) {
      v.removeAttribute('autoplay');
      v.pause();
      v.controls = true;
    }
  }
} catch {
  /* niente */
}

// Visite anonime: quante persone arrivano sul sito, da dove e su quali pagine. Nessun cookie,
// nessun identificativo: un contatore per giorno e ora sul nostro server (vedi la privacy).
(() => {
  try {
    const appLink = [...document.querySelectorAll('a[href]')]
      .map((a) => new URL(a.href, window.location.href))
      .find((u) => u.host !== window.location.host && (u.hostname.startsWith('app.') || u.port === '5173'));
    if (!appLink || !navigator.sendBeacon) return;
    const endpoint = `${appLink.origin}/v1/visita`;

    const p = window.location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/index';
    const nome = p.slice(p.lastIndexOf('/') + 1);
    const pagina = nome === 'index' || nome === '' ? 'home' : nome;
    if (!['home', 'inizia', 'professionisti', 'regalo', 'privacy', 'condizioni', 'note-legali'].includes(pagina)) return;

    const ua = navigator.userAgent;
    const dispositivo = /iPhone|iPod/.test(ua)
      ? 'iphone'
      : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
        ? 'ipad'
        : /Android/.test(ua)
          ? 'android'
          : /Macintosh/.test(ua)
            ? /Chrome\//.test(ua) && !/Edg\//.test(ua)
              ? 'mac-chrome'
              : /Safari\//.test(ua) && !/Chrome|Chromium|Firefox|Edg\//.test(ua)
                ? 'mac-safari'
                : 'mac-altro'
            : /Windows/.test(ua)
              ? 'windows'
              : 'altro';

    let provenienza = da && /^[a-z0-9-]{1,40}$/i.test(da) ? da.toLowerCase() : '';
    if (!provenienza) {
      let host = '';
      try {
        host = document.referrer ? new URL(document.referrer).hostname : '';
      } catch {
        host = '';
      }
      if (!host) provenienza = 'diretto';
      else if (host === window.location.hostname) provenienza = 'diretto';
      else if (/google\.|bing\.|duckduckgo\.|ecosia\.|yahoo\.|qwant\./.test(host)) provenienza = 'ricerca';
      else if (/facebook\.|fb\.|instagram\./.test(host)) provenienza = 'facebook';
      else if (/linkedin\./.test(host)) provenienza = 'linkedin';
      else if (host.startsWith('app.')) provenienza = 'app';
      else provenienza = 'altro-sito';
    }

    const manda = (tipo, pag) => {
      const corpo = JSON.stringify({ tipo, pagina: pag, da: provenienza, dispositivo });
      navigator.sendBeacon(endpoint, new Blob([corpo], { type: 'text/plain' }));
    };

    let nuova = true;
    try {
      nuova = !sessionStorage.getItem('memoriae-visita');
      sessionStorage.setItem('memoriae-visita', '1');
    } catch {
      nuova = true;
    }
    if (nuova) manda('ingresso', pagina);
    manda('pagina', pagina);

    for (const a of document.querySelectorAll('a[href*="guida-memoriae.pdf"]')) {
      a.addEventListener('click', () => manda('pagina', 'guida-pdf'));
    }
  } catch {
    /* il conteggio non deve mai disturbare la pagina */
  }
})();
