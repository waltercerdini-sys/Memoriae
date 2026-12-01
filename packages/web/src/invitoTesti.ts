/** Testi dell'invito: dicono per che cosa si è stati scelti, con parole tranquille. */
export function titoloInvito(proprietario: string, ruolo?: string): string {
  return ruolo === 'destinatario'
    ? `${proprietario} ha pensato a te per ricordi e documenti`
    : `${proprietario} ti chiede di essere una sua persona di fiducia`;
}

/** Detto chiaramente a chi viene invitato: aiutare non costa nulla. */
export const GRATUITO_PER_FIDUCIA =
  'Come persona di fiducia non paghi nulla, ora e in futuro. In più, se vuoi, puoi usare anche tu una tua cassaforte, gratis per 30 giorni.';

export function spiegazioneInvito(proprietario: string, ruolo?: string): string {
  return ruolo === 'destinatario'
    ? `Un giorno potrai ricevere, in modo sicuro, le foto, le lettere o i documenti che ${proprietario} ha scelto per te. Oggi non vedi nulla e non devi fare niente.`
    : `Vuol dire che, se un giorno servirà, potrai aiutare la sua famiglia a trovare conti, abbonamenti e documenti. Oggi non vedi nulla del contenuto e non devi fare niente.`;
}
