import type { Envelope, PasswordKdfParams } from '@memoriae/crypto';

/** Chiamate al server. I cookie di sessione viaggiano da soli (stesso dominio). */

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.errore ?? `Errore ${res.status}`);
  return data as T;
}

export interface Utente {
  id: string;
  nome: string;
  email: string;
}

export interface Accesso {
  metodo: 'passkey' | 'password' | 'recovery-code';
  credentialId?: string | null;
  parametri?: PasswordKdfParams | null;
  chiaveCifrata: Envelope;
}

export interface CassaforteRemota {
  id: string;
  chiavePubblica: string;
  chiavePrivataCifrata: Envelope;
  accessi: Accesso[];
}

export type TipoVoce = 'account' | 'documento' | 'cartella' | 'istruzione' | 'crypto' | 'dispositivo' | 'lettera' | 'ricordo';

/** Lettera nel tempo: a chi va e da quando si può leggere (null = appena possibile dopo l'apertura). */
export interface MetaLettera {
  /** Una o più persone (ognuna riceve la lettera nel suo pacchetto). */
  destinatari: string[];
  consegnaIl: string | null;
}

export interface VoceRemota {
  id: string;
  tipo: TipoVoce;
  emergenza: boolean;
  chiaveVoceCifrata: Envelope;
  contenuto: Envelope;
  /** File cifrati della voce (id e dimensione; il nome è nel contenuto cifrato). */
  file: { id: string; byte: number }[];
  lettera?: { destinatari: string[]; consegnaIl: string | null };
  creataIl: string;
  modificataIl: string;
}

export interface Fornitore {
  slug: string;
  nome: string;
  categoria: string;
  daVivi: string[];
  perGliEredi: string[];
  fonte: string | null;
  verificatoIl: string | null;
  verifica: 'verificato' | 'parziale' | 'da-verificare';
  nota: string | null;
  domini: string[];
  /** Ultimo controllo automatico della pagina ufficiale. */
  controllataIl: string | null;
  statoPagina: 'invariata' | 'cambiata' | 'irraggiungibile' | null;
  daRicontrollare: boolean;
}

export interface SchedaDaRicontrollare {
  slug: string;
  nome: string;
  fonte: string | null;
  stato: 'cambiata' | 'irraggiungibile' | 'invariata' | null;
  controllataIl: string | null;
  verificatoIl: string | null;
}

export type Ruolo = 'fiduciario' | 'destinatario' | 'fiduciario-destinatario';
export interface StatoCarte {
  prezzo: number;
  /** Carte in prenotazione: da quando partono le spedizioni. */
  spedizioneDa?: string | null;
  pagamentoDiProva: boolean;
  /** Falso finché i pagamenti non sono aperti: i pulsanti dicono «Disponibile a breve». */
  pagamentiAttivi?: boolean;
  carte: { id: string; finale: string; stato: 'spedita' | 'attiva' | 'disattivata'; attivataIl: string | null; creataIl: string }[];
  ordini: { id: string; quantita: number; chf: number; stato: 'in-attesa' | 'pagato' | 'spedito'; regalo: boolean; spedizione: string | null; spedito: string | null; tracking: string | null; creatoIl: string }[];
}
export type EsitoCarta =
  | { esito: 'non-valida' | 'ripetuta' | 'disattivata' | 'da-attivare' | 'attivata' | 'magazzino' }
  | { esito: 'valida'; nome: string; token: string; tua: boolean; fiducia: boolean };
export interface IndirizzoCarta {
  nome: string;
  /** Presso (c/o): casa per anziani, parenti o un altro destinatario. */
  presso?: string;
  riga1: string;
  riga2?: string;
  cap: string;
  citta: string;
  paese: 'CH' | 'LI';
}
export interface LottoCarte {
  id: string;
  nome: string;
  fornitore: string | null;
  quantita: number;
  creatoIl: string;
  /** Carte di cui il fornitore ha consegnato l'UID. */
  registrate: number;
  inMagazzino: number;
  assegnate: number;
}
export interface DatiFornitore {
  nome: string;
  chiaveMeta: string;
  chiaveFile: string;
  collegamento: string;
  codici: { numero: number; codice: string; qr: string }[];
}
export interface OrdineOperatore {
  id: string;
  stato: 'pagato' | 'spedito';
  quantita: number;
  regalo: boolean;
  pagatoIl: string;
  speditoIl: string | null;
  tracking: string | null;
  indirizzo: { nome: string | null; presso: string | null; riga1: string | null; riga2: string | null; cap: string | null; citta: string | null; paese: string | null };
  carte: string[];
}

export interface Fatto {
  chiave: string;
  da: string;
  il: string;
}
export type DoveFatti = { caso: string } | { ricevuto: string };
const baseFatti = (d: DoveFatti) => ('caso' in d ? `/v1/fiducia/casi/${d.caso}` : `/v1/ricevuti/${d.ricevuto}`);

export type StatoInvito = 'da-invitare' | 'invitato' | 'accettato' | 'rifiutato' | 'revocato';

export interface Persona {
  id: string;
  ruolo: Ruolo;
  nome: string;
  email: string | null;
  statoInvito: StatoInvito;
  chiavePubblica: string | null;
  haMetaFiduciario: boolean;
  /** Aggiunta solo per ricevere una lettera: nessun invito finché la cassaforte non viene aperta. */
  soloLettere: boolean;
}

export interface PacchettoRemoto {
  destinatarioId: string;
  ambito: 'decesso' | 'emergenza';
  tipo: 'sealed-to-recipient' | 'release-only';
  esterno: Envelope;
}

export interface StatoControllo {
  intervalloGiorni: number;
  ultimoSonoQui: string;
  prossimaScadenza: string;
  inPausa: boolean;
  promemoriaInviati: number;
  stato: string;
}

export type Ambito = 'decesso' | 'emergenza';
export type StatoCaso = 'richiesta' | 'in-verifica' | 'respinta' | 'in-attesa' | 'bloccata' | 'rilasciata';

export interface Caso {
  id: string;
  ambito: Ambito;
  stato: StatoCaso;
  richiedente: string;
  richiestoDaMe: boolean;
  motivo: string | null;
  creatoIl: string;
  attesaFinoAl: string | null;
  rilasciatoIl: string | null;
  accessoFinoAl: string | null;
  nota: string | null;
  apribile: boolean;
}

export interface CassaforteAffidata {
  vaultId: string;
  personaId: string;
  ruolo: Ruolo;
  proprietario: string;
  casi: Caso[];
  /** Piano dell'intestatario scaduto: la persona di fiducia può rinnovarlo. */
  protezione: { stato: 'grazia' | 'scaduto'; graziaFinoAl: string | null } | null;
}

export interface VoceCondivisa {
  id: string;
  tipo: TipoVoce;
  /** null: lettera ancora chiusa (si apre il giorno indicato). */
  contenuto: Envelope | null;
  file: { id: string; byte: number }[];
  lettera?: { consegnaIl: string | null; aperta: boolean };
}

export interface DatiRilascio {
  vaultId: string;
  ambito: Ambito;
  proprietario: string;
  accessoFinoAl: string | null;
  metaMemoriae: string;
  metaFiduciario: { personaId: string; sigillata: string };
  mioPersonaId: string;
  pacchetti: { destinatarioId: string; nome: string; haAccount: boolean; tipo: PacchettoRemoto['tipo']; esterno: Envelope; consegnato: boolean }[];
}

export interface Ricevuto {
  id: string;
  vaultId: string;
  proprietario: string;
  ambito: Ambito;
  interno: string;
  consegnatoIl: string;
  accessoFinoAl: string | null;
}

export interface CasoOperatore {
  id: string;
  ambito: Ambito;
  stato: StatoCaso;
  proprietario: { nome: string; email: string };
  richiedente: { nome: string; email: string | null; ruolo: Ruolo };
  motivo: string | null;
  documenti: { id: string; nome: string; tipo: string; byte: number }[];
  creatoIl: string;
  attesaFinoAl: string | null;
  rilasciatoIl: string | null;
  verificatoDaMe: boolean;
  nota: string | null;
}

async function bytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new ApiError(res.status, 'File non disponibile');
  return new Uint8Array(await res.arrayBuffer());
}

export type Piano = 'essenziale' | 'famiglia';

export interface StatoPiano {
  stato: 'prova' | 'attivo' | 'in-ritardo' | 'grazia' | 'scaduto';
  piano: Piano | 'vita' | null;
  /** MEMORIAE a vita: nessuna scadenza e nessun rinnovo. */
  aVita: boolean;
  provaFinoAl: string;
  validoFinoAl: string | null;
  rinnovoAutomatico: boolean;
  famiglia: string | null;
  copertoDa: string | null;
  puoScrivere: boolean;
  haPortale: boolean;
  scadutoIl: string | null;
  graziaFinoAl: string | null;
  svuotataIl: string | null;
}

export interface OffertaPiano {
  id: Piano;
  nome: string;
  chfAnno: number;
  descrizione: string;
}

export interface OffertaVita {
  nome: string;
  chf: number;
  descrizione: string;
}

export interface ClienteAndamento {
  nome: string;
  email: string;
  iscrittoIl: string;
  da: string | null;
  stato: 'prova' | 'attivo' | 'a-vita' | 'in-ritardo' | 'famiglia-coperto' | 'grazia' | 'scaduto';
  piano: string | null;
  data: string | null;
  voci: number;
  persone: number;
  disdetto: boolean;
}

export interface OrdineFattura {
  id: string;
  studio: string;
  email: string;
  quantita: number;
  chf: number;
  nota: string | null;
  creatoIl: string;
  fatturaPagataIl: string | null;
  codici: { codice: string; usatoIl: string | null; bloccatoIl: string | null; collegamento: string }[];
}

export interface Andamento {
  generatoIl: string;
  iscritti: { oggi: number; settimana: number; mese: number; totale: number; comeFiducia: number };
  piani: { prova: number; essenziale: number; famiglia: number; vita: number; inRitardo: number; grazia: number; scaduti: number; disdetti: number };
  valore: { ricorrenteAnnuoChf: number; vitaChf: number };
  proveInScadenza: ClienteAndamento[];
  rinnovi: ClienteAndamento[];
  inGrazia: ClienteAndamento[];
  ultimiIscritti: ClienteAndamento[];
  regali: { ordiniPagati: number; codiciVenduti: number; codiciAttivati: number; incassoChf: number; daIncassareChf: number };
  carte: { daSpedire: number; carteDaSpedire: number };
  aperture: { daVerificare: number };
  avvio: StatoAvvio;
  sito: StatoVisite;
}

export interface StatoVisite {
  giorni: number;
  perGiorno: { giorno: string; visite: number; pagine: number }[];
  perProvenienza: { provenienza: string; visite: number }[];
  perPagina: { pagina: string; viste: number }[];
  perOra: number[];
  perDispositivo: { dispositivo: string; visite: number }[];
  visite: number;
  pagine: number;
}

export type PassoAvvio = 'benvenuto' | 'modulo' | 'passkey' | 'errore' | 'creata';
export interface StatoAvvio {
  giorni: number;
  perDispositivo: { dispositivo: string; passi: Record<PassoAvvio, number> }[];
  totali: Record<PassoAvvio, number>;
  aMeta: { nome: string; email: string; iscrittoIl: string; fase: 'passkey' | 'cassaforte' | 'vuota'; aiutoInviato: boolean }[];
}

export const api = {
  io: () => call<{ utente: Utente; haCassaforte: boolean }>('GET', '/v1/io'),
  registrazioneOpzioni: (nome: string, email: string, provenienza?: string) =>
    call<{ challengeId: string; opzioni: PublicKeyCredentialCreationOptionsJSONLike }>('POST', '/v1/registrazione/opzioni', { nome, email, provenienza }),
  andamento: () => call<Andamento>('GET', '/v1/operatore/andamento'),
  regaliFattura: () => call<{ chfCadauno: number; ordini: OrdineFattura[] }>('GET', '/v1/operatore/regali'),
  nuovoOrdineFattura: (d: { studio: string; email: string; quantita: number; chfCadauno?: number; nota?: string; mandaEmail: boolean }) =>
    call<{ id: string; codici: string[] }>('POST', '/v1/operatore/regali', d),
  mandaCodiciStudio: (id: string) => call<{ ok: true; mandati: number }>('POST', `/v1/operatore/regali/${id}/manda`),
  fatturaPagata: (id: string, pagato: boolean) => call<{ ok: true }>('POST', `/v1/operatore/regali/${id}/pagato`, { pagato }),
  bloccaCodici: (id: string, bloccato: boolean, codici?: string[]) => call<{ ok: true; cambiati: number }>('POST', `/v1/operatore/regali/${id}/blocca`, { bloccato, codici }),
  provenienze: () => call<{ provenienze: { da: string; iscritti: number; ultimo: string }[] }>('GET', '/v1/operatore/provenienze'),
  registrazioneVerifica: (challengeId: string, risposta: unknown) =>
    call<{ utente: Utente; credentialId: string; haCassaforte: boolean }>('POST', '/v1/registrazione/verifica', { challengeId, risposta }),
  accessoOpzioni: () => call<{ challengeId: string; opzioni: PublicKeyCredentialRequestOptionsJSONLike }>('POST', '/v1/accesso/opzioni'),
  accessoVerifica: (challengeId: string, risposta: unknown) =>
    call<{ utente: Utente; credentialId: string; haCassaforte: boolean }>('POST', '/v1/accesso/verifica', { challengeId, risposta }),
  uscita: () => call<{ ok: true }>('POST', '/v1/uscita'),
  creaCassaforte: (dati: { id: string; chiavePubblica: string; chiavePrivataCifrata: Envelope; accessi: Accesso[]; verificaRecupero: string }) =>
    call<{ id: string }>('POST', '/v1/cassaforte', dati),
  cassaforte: () => call<CassaforteRemota>('GET', '/v1/cassaforte'),
  sostituisciAccesso: (a: Accesso) => call<{ ok: true }>('PUT', '/v1/cassaforte/accessi', a),
  recuperoInizia: (email: string) => call<{ ok: true }>('POST', '/v1/recupero/inizia', { email }),
  recuperoVerificaEmail: (email: string, codice: string) =>
    call<{ cassaforteId: string; chiaveCifrata: Envelope }>('POST', '/v1/recupero/verifica-email', { email, codice }),
  recuperoPasskeyOpzioni: (verificaRecupero: string) =>
    call<{ challengeId: string; opzioni: PublicKeyCredentialCreationOptionsJSONLike }>('POST', '/v1/recupero/passkey/opzioni', { verificaRecupero }),
  recuperoCompleta: (challengeId: string, risposta: unknown, verificaRecupero: string) =>
    call<{ utente: Utente; credentialId: string }>('POST', '/v1/recupero/completa', { challengeId, risposta, verificaRecupero }),
  voci: () => call<{ voci: VoceRemota[] }>('GET', '/v1/cassaforte/voci'),
  creaVoce: (v: { id: string; tipo: TipoVoce; emergenza: boolean; chiaveVoceCifrata: Envelope; contenuto: Envelope; lettera?: MetaLettera }) =>
    call<{ id: string }>('POST', '/v1/cassaforte/voci', v),
  modificaVoce: (id: string, dati: { contenuto?: Envelope; emergenza?: boolean; lettera?: MetaLettera }) => call<{ ok: true }>('PATCH', `/v1/cassaforte/voci/${id}`, dati),
  persone: () => call<{ persone: Persona[] }>('GET', '/v1/cassaforte/persone'),
  aggiungiPersona: (p: { id: string; ruolo: Ruolo; nome: string; email?: string; soloLettere?: boolean }) => call<{ id: string }>('POST', '/v1/cassaforte/persone', p),
  modificaPersona: (id: string, p: { nome?: string; email?: string | null }) => call<{ ok: true }>('PATCH', `/v1/cassaforte/persone/${id}`, p),
  rimuoviPersona: (id: string) => call<{ ok: true }>('DELETE', `/v1/cassaforte/persone/${id}`),
  invita: (id: string) => call<{ ok: true }>('POST', `/v1/cassaforte/persone/${id}/invito`),
  invito: (token: string) => call<{ proprietario: string; ruolo: Ruolo; nome: string }>('GET', `/v1/inviti/${token}`),
  accettaInvito: (token: string) => call<{ ok: true; proprietario: string }>('POST', '/v1/inviti/accetta', { token }),
  rifiutaInvito: (token: string) => call<{ ok: true }>('POST', '/v1/inviti/rifiuta', { token }),
  fiducia: () => call<{ cassaforti: CassaforteAffidata[] }>('GET', '/v1/fiducia'),
  chiediApertura: (vaultId: string, ambito: Ambito, motivo: string) => call<{ id: string }>('POST', `/v1/fiducia/${vaultId}/richieste`, { ambito, motivo }),
  caricaDocumento: async (casoId: string, file: File) => {
    const q = new URLSearchParams({ nome: file.name, tipo: file.type || 'application/octet-stream' });
    const res = await fetch(`/v1/fiducia/casi/${casoId}/documenti?${q}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/octet-stream' },
      body: file,
    });
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.errore ?? 'Caricamento non riuscito');
  },
  datiRilascio: (casoId: string) => call<DatiRilascio>('GET', `/v1/fiducia/casi/${casoId}/rilascio`),
  vociCaso: (casoId: string) => call<{ voci: VoceCondivisa[] }>('GET', `/v1/fiducia/casi/${casoId}/voci`),
  fileCaso: (casoId: string, itemId: string, fileId: string) => bytes(`/v1/fiducia/casi/${casoId}/voci/${itemId}/file/${fileId}`),
  consegna: (casoId: string, destinatarioId: string, interno: string) => call<{ ok: true }>('POST', `/v1/fiducia/casi/${casoId}/consegne`, { destinatarioId, interno }),
  ricevuti: () => call<{ ricevuti: Ricevuto[] }>('GET', '/v1/ricevuti'),
  vociRicevute: (id: string) => call<{ voci: VoceCondivisa[] }>('GET', `/v1/ricevuti/${id}/voci`),
  fileRicevuto: (id: string, itemId: string, fileId: string) => bytes(`/v1/ricevuti/${id}/voci/${itemId}/file/${fileId}`),
  /** Avanzamento delle pratiche dopo l'apertura, condiviso fra chi se ne occupa. */
  carte: () => call<StatoCarte>('GET', '/v1/carte'),
  ordinaCarte: (quantita: number, regalo: boolean) => call<{ url: string }>('POST', '/v1/carte/ordina', { quantita, regalo }),
  disattivaCarta: (id: string) => call<{ ok: true }>('POST', `/v1/carte/${id}/disattiva`),
  ordineCarteProva: (id: string) => call<{ quantita: number; chf: number; regalo: boolean; pagato: boolean }>('GET', `/v1/carte/ordini/${id}`),
  pagaCarteProva: (id: string, indirizzo: IndirizzoCarta) => call<{ ok: true }>('POST', `/v1/carte/ordini/${id}/paga-prova`, indirizzo),
  cartaToccata: (picc: string, cmac: string) => call<EsitoCarta>('GET', `/v1/carta?picc=${encodeURIComponent(picc)}&cmac=${encodeURIComponent(cmac)}`),
  cartaDaQr: (codice: string) => call<EsitoCarta>('GET', `/v1/carta?q=${encodeURIComponent(codice)}`),
  lottiCarte: () => call<{ lotti: LottoCarte[] }>('GET', '/v1/operatore/carte/lotti'),
  nuovoLottoCarte: (nome: string, fornitore: string, quantita: number) => call<{ id: string }>('POST', '/v1/operatore/carte/lotti', { nome, fornitore, quantita }),
  datiFornitore: (lotto: string) => call<DatiFornitore>('GET', `/v1/operatore/carte/lotti/${lotto}/fornitore`),
  importaLottoCarte: (lotto: string, csv: string) =>
    call<{ registrate: number; gia: number; nErrori: number; errori: { riga: number; motivo: string }[] }>('POST', `/v1/operatore/carte/lotti/${lotto}/importa`, { csv }),
  avvisaDaCarta: (token: string, messaggio: string, contatto: string) => call<{ avvisati: number }>('POST', '/v1/carta/avvisa', { token, messaggio, contatto }),
  ordiniCarteOperatore: () => call<{ ordini: OrdineOperatore[] }>('GET', '/v1/operatore/carte/ordini'),
  programmaCarta: (uid: string) => call<{ uid: string; chiaveMeta: string; chiaveFile: string; collegamento: string }>('GET', `/v1/operatore/carte/programma?uid=${uid}`),
  abbinaCarta: (ordine: string, codice: string) => call<{ ok: true }>('POST', `/v1/operatore/carte/ordini/${ordine}/carte`, { codice }),
  cartaSpedita: (ordine: string, tracking: string) => call<{ ok: true }>('POST', `/v1/operatore/carte/ordini/${ordine}/spedito`, { tracking }),
  simulaCarta: (uid: string) => call<{ collegamento: string }>('GET', `/v1/operatore/carte/simula?uid=${uid}`),
  promemoriaRicordi: () => call<{ attivo: boolean }>('GET', '/v1/ricordi/promemoria'),
  impostaPromemoriaRicordi: (attivo: boolean) => call<{ attivo: boolean }>('PUT', '/v1/ricordi/promemoria', { attivo }),
  fatti: (dove: DoveFatti) => call<{ fatti: Fatto[] }>('GET', `${baseFatti(dove)}/fatti`),
  segnaFatto: (dove: DoveFatti, chiave: string, fatto: boolean) => call<{ fatti: Fatto[] }>('PUT', `${baseFatti(dove)}/fatti`, { chiave, fatto }),
  mieiCasi: () => call<{ casi: Caso[] }>('GET', '/v1/cassaforte/casi'),
  bloccaCaso: (id: string) => call<{ ok: true }>('POST', `/v1/cassaforte/casi/${id}/blocca`),
  chiudiEmergenza: (id: string) => call<{ ok: true }>('POST', `/v1/cassaforte/casi/${id}/chiudi`),
  infoBlocco: (token: string) => call<{ richiedente: string; ambito: Ambito; stato: StatoCaso; attesaFinoAl: string | null }>('GET', `/v1/blocca/${token}`),
  bloccaDaEmail: (token: string) => call<{ ok: true }>('POST', `/v1/blocca/${token}`),
  operatore: () => call<{ operatore: true; prova: boolean }>('GET', '/v1/operatore'),
  stato: () => call<{ anteprima: boolean }>('GET', '/v1/stato'),
  casiOperatore: () => call<{ casi: CasoOperatore[] }>('GET', '/v1/operatore/casi'),
  catalogoDaRicontrollare: () => call<{ daRicontrollare: SchedaDaRicontrollare[] }>('GET', '/v1/operatore/catalogo'),
  schedaRicontrollata: (slug: string) => call<{ ok: true }>('POST', `/v1/operatore/catalogo/${slug}/ricontrollato`),
  documentoOperatore: (casoId: string, docId: string) => bytes(`/v1/operatore/casi/${casoId}/documenti/${docId}`),
  avviaVerifica: (id: string) => call<{ ok: true }>('POST', `/v1/operatore/casi/${id}/avvia`),
  approva: (id: string, nota?: string) => call<{ ok: true; attesaFinoAl: string }>('POST', `/v1/operatore/casi/${id}/approva`, { nota }),
  respingi: (id: string, nota: string) => call<{ ok: true }>('POST', `/v1/operatore/casi/${id}/respingi`, { nota }),
  rilascio: () => call<{ configurato: boolean; copiaProprietario: Envelope | null }>('GET', '/v1/cassaforte/rilascio'),
  impostaRilascio: (d: { copiaProprietario: Envelope; metaMemoriae: { decesso: string; emergenza: string }; metaFiduciari: { personaId: string; sigillata: string }[] }) =>
    call<{ ok: true }>('PUT', '/v1/cassaforte/rilascio', d),
  metaFiduciario: (personaId: string, sigillata: string) => call<{ ok: true }>('PUT', `/v1/cassaforte/persone/${personaId}/meta`, { sigillata }),
  pacchetti: (riferimentoRilascio: string, pacchetti: PacchettoRemoto[]) =>
    call<{ ok: true; numero: number }>('PUT', '/v1/cassaforte/pacchetti', { riferimentoRilascio, pacchetti }),
  eliminaVoce: (id: string) => call<{ ok: true }>('DELETE', `/v1/cassaforte/voci/${id}`),
  caricaFile: async (id: string, fileId: string, bytes: Uint8Array) => {
    const res = await fetch(`/v1/cassaforte/voci/${id}/file/${fileId}`, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/octet-stream' },
      body: bytes,
    });
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.errore ?? 'Caricamento non riuscito');
  },
  scaricaFile: (id: string, fileId: string) => bytes(`/v1/cassaforte/voci/${id}/file/${fileId}`),
  eliminaFile: (id: string, fileId: string) => call<{ ok: true }>('DELETE', `/v1/cassaforte/voci/${id}/file/${fileId}`),
  controllo: () => call<StatoControllo>('GET', '/v1/cassaforte/controllo'),
  impostaControllo: (intervalloGiorni: number, inPausa: boolean) => call<{ ok: true }>('PUT', '/v1/cassaforte/controllo', { intervalloGiorni, inPausa }),
  sonoQui: () => call<{ ok: true }>('POST', '/v1/cassaforte/sono-qui'),
  sonoQuiDaEmail: (token: string) => call<{ ok: true }>('POST', `/v1/sono-qui/${token}`),
  piani: () => call<{ piani: OffertaPiano[]; vita: OffertaVita; pagamentoDiProva: boolean; pagamentiAttivi?: boolean }>('GET', '/v1/piani'),
  pagaVita: () => call<{ url: string }>('POST', '/v1/abbonamento/vita'),
  abbonamento: () => call<StatoPiano>('GET', '/v1/abbonamento'),
  prezzoRegalo: () => call<{ chf: number; pagamentoDiProva: boolean; pagamentiAttivi?: boolean }>('GET', '/v1/regali/prezzo'),
  ordinaRegali: (b: { nome: string; email: string; quantita: number }) => call<{ url: string }>('POST', '/v1/regali/ordina', b),
  ordineRegali: (id: string) =>
    call<{ quantita: number; chf: number; pagato: boolean; email: string; codici: { codice: string; usato: boolean; collegamento: string }[] }>('GET', `/v1/regali/${id}`),
  pagaRegaliProva: (id: string) => call<{ ok: true }>('POST', `/v1/regali/${id}/paga-prova`),
  riscattaRegalo: (codice: string) => call<{ validoFinoAl: string }>('POST', '/v1/regalo/riscatta', { codice }),
  paga: (piano: Piano) => call<{ url: string }>('POST', '/v1/abbonamento/checkout', { piano }),
  gestisciPagamento: () => call<{ url: string }>('POST', '/v1/abbonamento/gestisci'),
  famiglia: (email: string | null) => call<{ ok: true }>('PUT', '/v1/abbonamento/famiglia', { email }),
  pagamentoProva: (id: string) => call<{ piano: Piano | 'vita'; nome: string; chf: number; pagato: boolean; per: string | null }>('GET', `/v1/pagamenti/prova/${id}`),
  rinnovaPer: (vaultId: string, piano: Piano) => call<{ url: string }>('POST', `/v1/fiducia/${vaultId}/rinnova`, { piano }),
  pagaProva: (id: string) => call<{ ok: true; ordineCarta?: string | null }>('POST', `/v1/pagamenti/prova/${id}/paga`),
  fornitori: () => call<{ fornitori: Fornitore[] }>('GET', '/v1/fornitori'),
};

/** Forme JSON delle opzioni WebAuthn (come le produce il server). */
export interface PublicKeyCredentialCreationOptionsJSONLike {
  challenge: string;
  rp: { name: string; id?: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: { type: 'public-key'; alg: number }[];
  timeout?: number;
  excludeCredentials?: { id: string; type: 'public-key'; transports?: string[] }[];
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
}

export interface PublicKeyCredentialRequestOptionsJSONLike {
  challenge: string;
  rpId?: string;
  timeout?: number;
  userVerification?: UserVerificationRequirement;
  allowCredentials?: { id: string; type: 'public-key'; transports?: string[] }[];
}
