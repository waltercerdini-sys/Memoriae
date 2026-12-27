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
    // I dispositivi di chi gestisce MEMORIAE non vanno contati: memoriae.ch/?non-contarmi lo ricorda
    // su questo browser (memoriae.ch/?conta-di-nuovo lo annulla).
    const q = new URLSearchParams(window.location.search);
    if (q.has('non-contarmi') || q.has('conta-di-nuovo')) {
      const escludi = q.has('non-contarmi');
      if (escludi) localStorage.setItem('memoriae-non-contare', '1');
      else localStorage.removeItem('memoriae-non-contare');
      const avviso = document.createElement('div');
      avviso.textContent = escludi
        ? 'Fatto: le visite da questo browser non vengono più contate.'
        : 'Fatto: le visite da questo browser vengono di nuovo contate.';
      avviso.setAttribute('role', 'status');
      avviso.style.cssText =
        'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#23362f;color:#fff;padding:12px 20px;border-radius:12px;font-weight:700;z-index:99;max-width:90vw;text-align:center';
      document.body.append(avviso);
      setTimeout(() => avviso.remove(), 6000);
    }
    if (localStorage.getItem('memoriae-non-contare')) return;
  } catch {
    /* archivio del browser non disponibile: si conta normalmente */
  }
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

    // Programmi automatici (motori di ricerca, anteprime dei link): non sono persone, non si contano.
    if (navigator.webdriver || /bot|crawl|spider|slurp|headless|lighthouse|inspectiontool|preview|facebookexternalhit|embedly|pingdom|monitor/i.test(ua)) return;

    // Una visita conta solo dopo 3 secondi con la pagina aperta e visibile: chi passa in un attimo non legge.
    const conta = () => {
      let nuova = true;
      try {
        nuova = !sessionStorage.getItem('memoriae-visita');
        sessionStorage.setItem('memoriae-visita', '1');
      } catch {
        nuova = true;
      }
      if (nuova) manda('ingresso', pagina);
      manda('pagina', pagina);
    };
    let visibile = 0;
    let dal = document.visibilityState === 'visible' ? Date.now() : 0;
    let fatto = false;
    let timer = 0;
    const prova = () => {
      if (fatto) return;
      const ora = Date.now();
      const tot = visibile + (dal ? ora - dal : 0);
      if (tot >= 3000) {
        fatto = true;
        conta();
      } else if (dal) {
        clearTimeout(timer);
        timer = setTimeout(prova, 3000 - tot);
      }
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (!dal) dal = Date.now();
      } else if (dal) {
        visibile += Date.now() - dal;
        dal = 0;
      }
      prova();
    });
    prova();

    for (const a of document.querySelectorAll('a[href*="guida-memoriae.pdf"]')) {
      a.addEventListener('click', () => manda('pagina', 'guida-pdf'));
    }
  } catch {
    /* il conteggio non deve mai disturbare la pagina */
  }
})();
