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
