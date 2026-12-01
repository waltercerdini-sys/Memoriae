/**
 * Collegamento personale di una fiduciaria, di un notaio o di una campagna: app.memoriae.ch/?da=rossi.
 * Si ricorda per 60 giorni su questo dispositivo e si manda con la registrazione, per sapere chi porta i clienti.
 */
const CHIAVE = 'memoriae-provenienza';
const DURATA = 60 * 86_400_000;

export function leggiProvenienza(): string | undefined {
  try {
    const da = new URLSearchParams(window.location.search).get('da')?.trim().toLowerCase();
    if (da && /^[a-z0-9-]{1,40}$/.test(da)) localStorage.setItem(CHIAVE, JSON.stringify({ da, il: Date.now() }));
    const s = localStorage.getItem(CHIAVE);
    if (!s) return undefined;
    const v = JSON.parse(s) as { da: string; il: number };
    return Date.now() - v.il < DURATA ? v.da : undefined;
  } catch {
    return undefined;
  }
}
