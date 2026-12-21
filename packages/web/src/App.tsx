import { GRATUITO_PER_FIDUCIA, spiegazioneInvito, titoloInvito } from './invitoTesti';
import { useCallback, useEffect, useRef, useState } from 'react';
import { NOME_PIANO, pianoScelto } from './pianoScelto';
import { api, ApiError, type Utente } from './api';
import { Inventario, type InvitoInSospeso } from './Inventario';
import { PagamentoProva } from './Piano';
import { PagamentoCarteProva } from './CartaMemoriae';
import { Recupero } from './Recupero';
import { VisoreDocumento } from './VisoreDocumento';
import { PulsanteAiuto, useAiuto, type PaginaAiuto } from './aiuto';
import { apriConPasskey, apriConPassword, creaCassaforte, metodoPer, type SegretoAccesso } from './vault';
import { createPasskey, messaggioPasskey, passkeysSupported, prfOnly, usePasskey } from './webauthn';
import { dispositivo, indirizzoPerTelefono, qrSvg, sbloccoIntegrato, segnaPasso, suTelefono } from './avvio';
import { DoveSalvarePasskey } from './passkeyGuida';
import { leggiProvenienza } from './provenienza';
import { codiceRegaloInSospeso } from './regalo';
import { Marchio } from './Marchio';

type Schermata =
  | { nome: 'caricamento' }
  | { nome: 'benvenuto' }
  | { nome: 'registrazione' }
  | { nome: 'password-nuova'; credentialId: string }
  | { nome: 'codice'; codice: string; vaultId: string; vaultKey: Uint8Array }
  | { nome: 'accesso'; messaggio?: string }
  | { nome: 'password-apri' }
  | { nome: 'recupero' }
  | { nome: 'inventario'; vaultId: string; vaultKey: Uint8Array };

// Il collegamento ?da=… si ricorda subito, prima che l'indirizzo venga ripulito.
leggiProvenienza();

export function App() {
  const [s, setS] = useState<Schermata>({ nome: 'caricamento' });
  const [utente, setUtente] = useState<Utente | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [occupato, setOccupato] = useState(false);
  const [invito, setInvito] = useState<InvitoInSospeso | null>(null);

  // Collegamento d'invito ricevuto per e-mail: ?invito=<token>
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('invito');
    if (!token) return;
    api
      .invito(token)
      .then((r) => setInvito({ token, proprietario: r.proprietario, ruolo: r.ruolo, nome: r.nome }))
      .catch(() => setErrore('Questo invito non è più valido: chiedi a chi te l\'ha mandato di inviarlo di nuovo.'));
  }, []);

  // Collegamento del promemoria «sono qui»: un clic, senza accedere.
  const [grazie, setGrazie] = useState<string | null>(null);
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('sonoqui');
    if (!token) return;
    window.history.replaceState(null, '', window.location.pathname);
    api
      .sonoQuiDaEmail(token)
      .then(() => setGrazie('Grazie! Abbiamo registrato che stai bene. Non serve fare altro.'))
      .catch(() => setGrazie('Questo collegamento è già stato usato o è scaduto. Se vuoi confermare che stai bene, entra nell\'app.'));
  }, []);

  // Collegamento «blocca» nell'e-mail al proprietario: funziona senza accedere.
  const [blocco, setBlocco] = useState<{ token: string; richiedente: string; ambito: string; fatto: boolean } | null>(null);
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('blocca');
    if (!token) return;
    window.history.replaceState(null, '', window.location.pathname);
    api
      .infoBlocco(token)
      .then((r) => setBlocco({ token, richiedente: r.richiedente, ambito: r.ambito, fatto: false }))
      .catch(() => setErrore('Questo collegamento è già stato usato oppure la richiesta è già chiusa.'));
  }, []);
  const bloccaOra = () =>
    esegui(async () => {
      if (!blocco) return;
      await api.bloccaDaEmail(blocco.token);
      setBlocco({ ...blocco, fatto: true });
    });

  // Ritorno dalla pagina di pagamento (o dalla pagina di prova).
  const [pagamento] = useState(() => new URLSearchParams(window.location.search).get('pagamento'));
  const [ordineCarte] = useState(() => new URLSearchParams(window.location.search).get('ordine-carte'));
  const inPagamento = !!pagamento || !!ordineCarte;
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const pagato = q.get('pagato');
    const portale = q.get('portale');
    const carte = q.get('carte');
    if (pagato === null && portale === null && carte === null) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (carte === 'pagate') setGrazie('Grazie! Abbiamo ricevuto l\'ordine della Carta MEMORIAE: ti scriviamo quando parte. Quando arriva, apri MEMORIAE e avvicinala al telefono.');
    else if (carte === 'annullato') setGrazie('Ordine annullato: non ti è stato addebitato nulla.');
    else if (pagato === '1') setGrazie('Grazie! Il pagamento è andato a buon fine: il tuo piano è attivo. Riapri la cassaforte con la passkey.');
    else if (pagato === '0') setGrazie('Pagamento annullato: non ti è stato addebitato nulla.');
    else setGrazie('In questa versione di prova non c\'è una pagina del servizio di pagamento da gestire.');
  }, []);

  const chiudiInvito = () => {
    setInvito(null);
    window.history.replaceState(null, '', window.location.pathname);
  };

  useEffect(() => {
    api
      .io()
      .then((r) => {
        setUtente(r.utente);
        setS({ nome: 'accesso', messaggio: 'Per sicurezza la cassaforte va riaperta con la passkey.' });
      })
      .catch(() => setS({ nome: 'benvenuto' }));
  }, []);

  async function esegui(fn: () => Promise<void>) {
    setErrore(null);
    setOccupato(true);
    try {
      await fn();
    } catch (e) {
      const msg = e instanceof ApiError || e instanceof Error ? e.message : String(e);
      setErrore(messaggioPasskey(e, s.nome === 'registrazione' ? 'creazione' : 'accesso') ?? msg);
    } finally {
      setOccupato(false);
    }
  }

  async function completaCreazione(segreto: SegretoAccesso) {
    const { vaultId, vaultKey, codiceRecupero } = await creaCassaforte(segreto);
    segnaPasso('creata');
    setS({ nome: 'codice', codice: codiceRecupero, vaultId, vaultKey });
  }

  const registra = (nome: string, email: string) =>
    esegui(async () => {
      const { challengeId, opzioni } = await api.registrazioneOpzioni(nome, email, leggiProvenienza());
      segnaPasso('passkey');
      const reg = await createPasskey(opzioni).catch((e: unknown) => {
        segnaPasso('errore');
        throw e;
      });
      const r = await api.registrazioneVerifica(challengeId, reg.risposta);
      setUtente(r.utente);
      // Il segreto della passkey: subito, oppure con un secondo tocco.
      const prf = reg.prf ?? (await prfOnly(reg.credentialId).catch(() => null));
      if (prf) await completaCreazione({ tipo: 'passkey', credentialId: reg.credentialId, prf });
      else setS({ nome: 'password-nuova', credentialId: reg.credentialId });
    });

  // Le opzioni d'accesso si chiedono al server prima del clic: così la richiesta della passkey parte
  // subito dentro il clic. Safari sul Mac la rifiuta («not allowed») se nel frattempo aspetta la rete.
  const opzioniPronte = useRef<{ dati: Awaited<ReturnType<typeof api.accessoOpzioni>>; at: number } | null>(null);
  const preparaAccesso = useCallback(() => {
    api
      .accessoOpzioni()
      .then((dati) => (opzioniPronte.current = { dati, at: Date.now() }))
      .catch(() => (opzioniPronte.current = null));
  }, []);
  useEffect(() => {
    if (s.nome !== 'accesso') return;
    preparaAccesso();
    const t = setInterval(preparaAccesso, 3 * 60 * 1000);
    return () => clearInterval(t);
  }, [s.nome, preparaAccesso]);

  const accedi = () =>
    esegui(async () => {
      const pronte = opzioniPronte.current && Date.now() - opzioniPronte.current.at < 4 * 60 * 1000 ? opzioniPronte.current.dati : null;
      opzioniPronte.current = null;
      const prossimo = setTimeout(preparaAccesso, 1500); // una sfida si usa una volta: la prossima è già pronta se serve riprovare
      void prossimo;
      const { challengeId, opzioni } = pronte ?? (await api.accessoOpzioni());
      const a = await usePasskey(opzioni);
      const r = await api.accessoVerifica(challengeId, a.risposta);
      setUtente(r.utente);
      if (!r.haCassaforte) {
        // Registrazione interrotta prima di creare la cassaforte: la completiamo adesso.
        const prf = a.prf ?? (await prfOnly(a.credentialId).catch(() => null));
        if (prf) await completaCreazione({ tipo: 'passkey', credentialId: a.credentialId, prf });
        else setS({ nome: 'password-nuova', credentialId: a.credentialId });
        return;
      }
      const remota = await api.cassaforte();
      const metodo = metodoPer(remota, a.credentialId);
      if (metodo === 'passkey' && a.prf) setS({ nome: 'inventario', vaultId: remota.id, vaultKey: await apriConPasskey(remota, a.credentialId, a.prf) });
      else if (metodo === 'password' || metodo === 'passkey') setS({ nome: 'password-apri' });
      else throw new Error('Nessun metodo per aprire la cassaforte da questo dispositivo');
    });

  const esci = () =>
    esegui(async () => {
      await api.uscita();
      setUtente(null);
      setS({ nome: 'benvenuto' });
    });

  const paginaAiuto: PaginaAiuto | null = ordineCarte
    ? 'pagamento-carta'
    : pagamento
      ? 'piano'
      : s.nome === 'caricamento' || s.nome === 'inventario'
        ? null
        : s.nome;
  useAiuto(paginaAiuto);

  return (
    <div className="pagina">
      <VisoreDocumento />
      <header className="testata">
        <Marchio />
        <PulsanteAiuto />
        {utente && s.nome !== 'benvenuto' && (
          <button className="link" onClick={esci} disabled={occupato}>
            Esci
          </button>
        )}
      </header>
      <main className="contenuto">
        {errore && (
          <p className="avviso" role="alert">
            {errore}
          </p>
        )}
        {grazie && (
          <p className="esito" role="status">
            {grazie}
          </p>
        )}
        {/* Dentro la cassaforte la richiesta compare già (con lo stesso pulsante): niente doppioni che restano dopo il blocco. */}
        {blocco && (s.nome !== 'inventario' || blocco.fatto) && (
          <div className="riquadro evidenza">
            {blocco.fatto ? (
              <>
                <h2>Richiesta bloccata</h2>
                <p>Non succede nulla: la tua cassaforte resta chiusa. Abbiamo avvisato le tue persone di fiducia.</p>
              </>
            ) : (
              <>
                <h2>{blocco.richiedente} ha chiesto di aprire la tua cassaforte</h2>
                <p>Motivo indicato: {blocco.ambito === 'emergenza' ? 'emergenza' : 'decesso'}. Se stai bene, bloccala: basta un clic.</p>
                <button className="primario" onClick={bloccaOra} disabled={occupato}>
                  Sto bene: blocca la richiesta
                </button>
              </>
            )}
          </div>
        )}
        {pagamento && <PagamentoProva id={pagamento} />}
        {ordineCarte && <PagamentoCarteProva id={ordineCarte} />}
        {!inPagamento && s.nome === 'caricamento' && <p className="tenue">Un momento…</p>}
        {invito && utente && s.nome === 'accesso' && (
          // Su questo dispositivo è già entrato qualcuno: l'invito potrebbe essere per un'altra persona.
          <div className="riquadro evidenza invito-altro">
            <h2>Un invito per {invito.nome ?? 'un\'altra persona'}</h2>
            <p>
              {invito.proprietario === utente.nome
                ? `Questo invito l'hai mandato tu, a ${invito.nome ?? 'una persona'}. Va aperto sul suo telefono o computer.`
                : `${invito.proprietario} ha scelto ${invito.nome ?? 'questa persona'} come ${invito.ruolo === 'destinatario' ? 'destinatario' : 'persona di fiducia'}.`}
            </p>
            <p>
              Su questo dispositivo è aperta la cassaforte di <strong>{utente.nome}</strong>.
            </p>
            <button className="primario" onClick={esci} disabled={occupato}>
              Non sono {utente.nome}: esci e continua
            </button>
            {invito.proprietario !== utente.nome && (
              <p className="tenue">Sei {utente.nome}? Apri la tua cassaforte qui sotto: poi potrai accettare l'invito.</p>
            )}
          </div>
        )}
        {invito && !utente && s.nome !== 'inventario' && (
          <div className="riquadro evidenza">
            <h2>{titoloInvito(invito.proprietario, invito.ruolo)}</h2>
            <p>{spiegazioneInvito(invito.proprietario, invito.ruolo)}</p>
            <p>
              Per accettare ti serve un tuo accesso a MEMORIAE: lo crei in un minuto con il telefono, senza password. Se ce l'hai già,
              accedi.
            </p>
            <p>
              <strong>{GRATUITO_PER_FIDUCIA}</strong>
            </p>
          </div>
        )}
        {s.nome === 'benvenuto' && (
          <Benvenuto supportato={passkeysSupported()} onCrea={() => { segnaPasso('modulo'); setS({ nome: 'registrazione' }); }} onAccedi={() => setS({ nome: 'accesso' })} />
        )}
        {s.nome === 'registrazione' && <Registrazione occupato={occupato} onInvia={registra} onIndietro={() => setS({ nome: 'benvenuto' })} />}
        {s.nome === 'password-nuova' && (
          <PasswordNuova
            occupato={occupato}
            onInvia={(password) => esegui(() => completaCreazione({ tipo: 'password', password }))}
          />
        )}
        {s.nome === 'codice' && <CodiceRecupero codice={s.codice} onFatto={() => setS({ nome: 'inventario', vaultId: s.vaultId, vaultKey: s.vaultKey })} />}
        {!inPagamento && s.nome === 'accesso' && (
          <section className="passo">
            <h1>Apri la tua cassaforte</h1>
            {s.messaggio && <p className="tenue">{s.messaggio}</p>}
            <p>Usa Face ID, l'impronta, oppure il PIN o la password con cui sblocchi il dispositivo.</p>
            <button className="primario" onClick={accedi} disabled={occupato}>
              {occupato ? 'Attendi…' : 'Accedi con la passkey'}
            </button>
            <button className="link" onClick={() => setS({ nome: 'recupero' })}>
              Ho perso la passkey o ho cambiato dispositivo
            </button>
            {!utente && (
              <button className="link" onClick={() => setS({ nome: 'benvenuto' })}>
                Indietro
              </button>
            )}
          </section>
        )}
        {s.nome === 'recupero' && (
          <Recupero
            onAnnulla={() => setS({ nome: 'accesso' })}
            onFatto={(vaultId, vaultKey, u) => {
              setUtente(u);
              setS({ nome: 'inventario', vaultId, vaultKey });
            }}
          />
        )}
        {s.nome === 'password-apri' && (
          <PasswordApri
            occupato={occupato}
            onInvia={(password) =>
              esegui(async () => {
                const remota = await api.cassaforte();
                setS({ nome: 'inventario', vaultId: remota.id, vaultKey: await apriConPassword(remota, password) });
              })
            }
          />
        )}
        {s.nome === 'inventario' && utente && (
          <Inventario vaultId={s.vaultId} vaultKey={s.vaultKey} utente={utente} invito={invito} onInvitoGestito={chiudiInvito} />
        )}
      </main>
    </div>
  );
}

function Benvenuto(p: { supportato: boolean; onCrea: () => void; onAccedi: () => void }) {
  useEffect(() => segnaPasso('benvenuto'), []);
  return (
    <section className="passo">
      <h1>La tua vita digitale, in ordine</h1>
      <p>
        Un posto sicuro per l'elenco dei tuoi account, i documenti importanti e le tue volontà. Tutto viene cifrato su questo
        dispositivo: nemmeno noi possiamo leggerlo.
      </p>
      {codiceRegaloInSospeso() && (
        <p className="riquadro evidenza">
          <strong>Hai ricevuto MEMORIAE in regalo.</strong> Crea la tua cassaforte con il telefono o il computer: il regalo, un anno di MEMORIAE, si attiva automaticamente
          appena sei dentro. Se hai già una cassaforte, entra con «Ho già una cassaforte».
        </p>
      )}
      {(() => {
        const sc = pianoScelto();
        return sc && sc !== 'prova' ? (
          <p className="riquadro evidenza">
            Hai scelto il piano <strong>{NOME_PIANO[sc]}</strong>. Prima crea la tua cassaforte: i primi 30 giorni sono gratuiti e subito dopo
            potrai attivare il piano.
          </p>
        ) : null;
      })()}
      {!p.supportato && <p className="avviso">Questo browser non supporta le passkey. Usa un browser aggiornato (Safari, Chrome, Edge, Firefox).</p>}
      <button className="primario" onClick={p.onCrea} disabled={!p.supportato}>
        Crea la tua cassaforte
      </button>
      <button className="secondario" onClick={p.onAccedi} disabled={!p.supportato}>
        Ho già una cassaforte
      </button>
      {!suTelefono() && <ContinuaSulTelefono />}
    </section>
  );
}

/** Sul computer: codice QR per continuare sul telefono, dove la passkey si crea con Face ID o l'impronta. */
function ContinuaSulTelefono(p: { titolo?: string }) {
  const svg = qrSvg(indirizzoPerTelefono(leggiProvenienza()));
  return (
    <div className="riquadro qr-telefono">
      <div className="qr-immagine" aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />
      <div>
        <strong>{p.titolo ?? 'Preferisci usare il telefono?'}</strong>
        <p>
          Inquadra questo codice con la fotocamera del telefono: MEMORIAE si apre lì, e la passkey si crea con Face ID o con l'impronta. È il modo più
          semplice.
        </p>
      </div>
    </div>
  );
}

/** Safari su un Mac senza sblocco integrato: la passkey rischia di fermarsi dopo «Continua». Lo diciamo prima. */
function AvvisoSafariMac() {
  const [mostra, setMostra] = useState(false);
  useEffect(() => {
    if (dispositivo() !== 'mac-safari') return;
    sbloccoIntegrato().then((si) => setMostra(si === false));
  }, []);
  if (!mostra) return null;
  return (
    <>
      <p className="avviso">
        <strong>Su questo Mac ti consigliamo un'altra strada.</strong> Il Mac non ha Touch ID, e con questa versione di Safari la creazione della passkey spesso si ferma dopo
        «Continua». Apri <strong>app.memoriae.ch</strong> con <strong>Chrome</strong> su questo Mac, oppure usa il telefono con il codice qui sotto.
      </p>
      <ContinuaSulTelefono titolo="Continua sul telefono" />
    </>
  );
}

function Registrazione(p: { occupato: boolean; onInvia: (nome: string, email: string) => void; onIndietro: () => void }) {
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  return (
    <form
      className="passo"
      onSubmit={(e) => {
        e.preventDefault();
        p.onInvia(nome.trim(), email.trim());
      }}
    >
      <h1>Crea la tua cassaforte</h1>
      <AvvisoSafariMac />
      <label>
        Nome e cognome
        <input value={nome} onChange={(e) => setNome(e.target.value)} required autoComplete="name" />
      </label>
      <label>
        E-mail
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
      </label>
      <p className="tenue">
        Al passo successivo il dispositivo ti chiederà Face ID, l'impronta, oppure il PIN o la password con cui lo sblocchi: è la tua passkey, la chiave per entrare. Non serve
        ricordare una password.
      </p>
      <DoveSalvarePasskey />
      <button className="primario" type="submit" disabled={p.occupato}>
        {p.occupato ? 'Attendi…' : 'Continua'}
      </button>
      <button className="link" type="button" onClick={p.onIndietro}>
        Indietro
      </button>
    </form>
  );
}

function PasswordNuova(p: { occupato: boolean; onInvia: (password: string) => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const ok = a.length >= 12 && a === b;
  return (
    <form
      className="passo"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) p.onInvia(a);
      }}
    >
      <h1>Scegli una password per la cassaforte</h1>
      <p>
        Il tuo dispositivo ti fa entrare con la passkey, ma non può proteggere il contenuto della cassaforte. Serve quindi anche una
        password, di almeno 12 caratteri. Una frase che ricordi bene va benissimo.
      </p>
      <label>
        Password
        <input type="password" value={a} onChange={(e) => setA(e.target.value)} autoComplete="new-password" minLength={12} required />
      </label>
      <label>
        Ripeti la password
        <input type="password" value={b} onChange={(e) => setB(e.target.value)} autoComplete="new-password" required />
      </label>
      {b.length > 0 && a !== b && <p className="avviso">Le due password non coincidono.</p>}
      <button className="primario" type="submit" disabled={!ok || p.occupato}>
        {p.occupato ? 'Creo la cassaforte…' : 'Crea la cassaforte'}
      </button>
    </form>
  );
}

function PasswordApri(p: { occupato: boolean; onInvia: (password: string) => void }) {
  const [a, setA] = useState('');
  return (
    <form
      className="passo"
      onSubmit={(e) => {
        e.preventDefault();
        p.onInvia(a);
      }}
    >
      <h1>Password della cassaforte</h1>
      <label>
        Password
        <input type="password" value={a} onChange={(e) => setA(e.target.value)} autoComplete="current-password" required />
      </label>
      <button className="primario" type="submit" disabled={p.occupato}>
        {p.occupato ? 'Apro…' : 'Apri'}
      </button>
    </form>
  );
}

function CodiceRecupero(p: { codice: string; onFatto: () => void }) {
  const [conservato, setConservato] = useState(false);
  return (
    <section className="passo">
      <h1>Il tuo codice di recupero</h1>
      <p>
        Se un giorno perdi il telefono o la passkey, questo codice è l'unico modo per riaprire la cassaforte. Noi non lo conosciamo e non
        possiamo recuperarlo.
      </p>
      <p className="codice" aria-label="Codice di recupero">
        {p.codice}
      </p>
      <p className="tenue">Stampalo o scrivilo a mano, e conservalo insieme al testamento o in cassaforte.</p>
      <button className="secondario" onClick={() => window.print()}>
        Stampa il codice
      </button>
      <label className="spunta">
        <input type="checkbox" checked={conservato} onChange={(e) => setConservato(e.target.checked)} />
        Ho stampato o scritto il codice e l'ho messo al sicuro
      </label>
      <button className="primario" onClick={p.onFatto} disabled={!conservato}>
        Vai alla cassaforte
      </button>
    </section>
  );
}
