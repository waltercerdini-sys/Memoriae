import qrcode from 'qrcode-generator';

/**
 * Aiuti per l'attivazione: tipo di dispositivo, conteggio anonimo dei passi, codice QR per passare al telefono.
 */
export type Dispositivo = 'iphone' | 'ipad' | 'android' | 'mac-safari' | 'mac-chrome' | 'mac-altro' | 'windows' | 'altro';
export type PassoAvvio = 'benvenuto' | 'modulo' | 'passkey' | 'errore' | 'creata';

export function dispositivo(): Dispositivo {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  // L'iPad recente si presenta come un Mac: lo riconosciamo dal tocco.
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ipad';
  if (/Android/.test(ua)) return 'android';
  if (/Macintosh/.test(ua)) {
    if (/Chrome\//.test(ua) && !/Edg\//.test(ua)) return 'mac-chrome';
    if (/Safari\//.test(ua) && !/Chrome|Chromium|Firefox|Edg\//.test(ua)) return 'mac-safari';
    return 'mac-altro';
  }
  if (/Windows/.test(ua)) return 'windows';
  return 'altro';
}

/** Telefono o tablet: qui l'attivazione è già la più semplice, niente codice QR. */
export function suTelefono(): boolean {
  const d = dispositivo();
  return d === 'iphone' || d === 'ipad' || d === 'android';
}

/** Conta un passo, in forma anonima. Non blocca mai nulla: se non riesce, pazienza. */
/** I dispositivi dell'operatore non vengono contati (si segna da solo aprendo la scheda Operatore). */
export function nonContareQuestoDispositivo(): void {
  try {
    localStorage.setItem('memoriae-non-contare', '1');
  } catch {
    /* archivio del browser non disponibile */
  }
}

export function segnaPasso(passo: PassoAvvio): void {
  try {
    if (localStorage.getItem('memoriae-non-contare')) return;
  } catch {
    /* archivio del browser non disponibile */
  }
  try {
    if (passo === 'benvenuto') {
      // Una volta per visita.
      if (sessionStorage.getItem('memoriae-avvio-visto')) return;
      sessionStorage.setItem('memoriae-avvio-visto', '1');
    }
  } catch {
    /* archivio del browser non disponibile */
  }
  fetch('/v1/avvio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passo, dispositivo: dispositivo() }),
    keepalive: true,
    credentials: 'omit',
  }).catch(() => {});
}

/**
 * Il dispositivo ha uno sblocco integrato (Touch ID, Face ID, Windows Hello…)?
 * null se il browser non sa rispondere.
 */
export async function sbloccoIntegrato(): Promise<boolean | null> {
  try {
    if (!window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable) return null;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return null;
  }
}

/** Indirizzo da aprire sul telefono: la stessa app, con la stessa provenienza (?da=…) se c'è. */
export function indirizzoPerTelefono(provenienza?: string): string {
  const u = new URL(window.location.origin + '/');
  if (provenienza) u.searchParams.set('da', provenienza);
  return u.toString();
}

/** Codice QR come immagine SVG (stringa), scuro su chiaro. */
export function qrSvg(testo: string): string {
  const q = qrcode(0, 'M');
  q.addData(testo);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
