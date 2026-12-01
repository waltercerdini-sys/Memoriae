/** Codice regalo arrivato con il collegamento (?regalo=RG-…): si ricorda finché la persona non entra e lo attiva. */
const CHIAVE = 'memoriae-regalo';
let giaPreso = false;

export function codiceRegaloInSospeso(): string | null {
  try {
    const url = new URL(window.location.href);
    const dalLink = url.searchParams.get('regalo');
    if (dalLink) {
      sessionStorage.setItem(CHIAVE, dalLink);
      // Tolto dall'indirizzo: ricaricando la pagina non si riprova ad attivarlo.
      url.searchParams.delete('regalo');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    }
    return sessionStorage.getItem(CHIAVE);
  } catch {
    return null;
  }
}

/** Il codice da attivare adesso, una volta sola (anche se la pagina chiede due volte). */
export function prendiCodiceRegalo(): string | null {
  if (giaPreso) return null;
  const c = codiceRegaloInSospeso();
  if (c) {
    giaPreso = true;
    dimenticaCodiceRegalo();
  }
  return c;
}

export function dimenticaCodiceRegalo(): void {
  try {
    sessionStorage.removeItem(CHIAVE);
  } catch {
    // niente da fare
  }
}
