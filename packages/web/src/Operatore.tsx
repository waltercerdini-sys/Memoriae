import { useCallback, useEffect, useState } from 'react';
import { OperatoreCarte } from './CartaMemoriae';
import { RegaliFattura } from './RegaliFattura';
import { api, type Andamento as DatiAndamento, type ClienteAndamento, type SchedaDaRicontrollare, type CasoOperatore, type PassoAvvio, type StatoAvvio, type StatoVisite } from './api';
import { salvaBytes } from './apertura';
import { nonContareQuestoDispositivo } from './avvio';

const data = (s: string) => new Date(s).toLocaleString('it-CH', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const STATI: Record<CasoOperatore['stato'], string> = {
  richiesta: 'Da verificare',
  'in-verifica': 'In verifica',
  'in-attesa': 'Approvata, in attesa',
  rilasciata: 'Rilasciata',
  bloccata: 'Bloccata dal proprietario',
  respinta: 'Respinta',
};

/** Pannello dell'operatore MEMORIAE: verifica umana di ogni richiesta d'apertura. */
export function Operatore({ prova }: { prova: boolean }) {
  // Chi apre la scheda Operatore è chi gestisce MEMORIAE: da qui in poi questo dispositivo non conta nell'attivazione.
  useEffect(() => nonContareQuestoDispositivo(), []);
  const [casi, setCasi] = useState<CasoOperatore[] | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [note, setNote] = useState<Record<string, string>>({});
  const carica = useCallback(() => api.casiOperatore().then((r) => setCasi(r.casi)).catch((e) => setErrore(e.message)), []);
  useEffect(() => {
    void carica();
  }, [carica]);

  async function azione(fn: () => Promise<unknown>) {
    setErrore(null);
    try {
      await fn();
      await carica();
    } catch (e) {
      setErrore((e as Error).message);
    }
  }

  if (!casi) return errore ? <p className="avviso">{errore}</p> : <p className="tenue">Un momento…</p>;
  const aperti = casi.filter((c) => c.stato === 'richiesta' || c.stato === 'in-verifica');
  const altri = casi.filter((c) => !aperti.includes(c));
  return (
    <div>
      {prova && (
        <p className="avviso">
          Modalità prova: chiunque può fare da operatore, ma mai sulle cassaforti in cui è coinvolto. In produzione solo gli operatori indicati.
        </p>
      )}
      {errore && <p className="avviso">{errore}</p>}
      <Andamento />
      <RegaliFattura />
      <h2>Da verificare ({aperti.length})</h2>
      {aperti.length === 0 && <p className="tenue">Nessuna richiesta in sospeso.</p>}
      {aperti.map((c) => (
        <div key={c.id} className="riquadro">
          <p>
            <span className="pillola">{c.ambito === 'emergenza' ? 'Emergenza' : 'Decesso'}</span> {STATI[c.stato]} · {data(c.creatoIl)}
          </p>
          <p>
            <strong>Cassaforte di</strong> {c.proprietario.nome} ({c.proprietario.email})
            <br />
            <strong>Chiede</strong> {c.richiedente.nome} {c.richiedente.email && `(${c.richiedente.email})`}
          </p>
          <p className="note">{c.motivo}</p>
          {c.documenti.map((d) => (
            <button key={d.id} className="secondario" onClick={() => azione(async () => salvaBytes(await api.documentoOperatore(c.id, d.id), d.nome, d.tipo))}>
              Documento «{d.nome}»
            </button>
          ))}
          {c.documenti.length === 0 && <p className="tenue">Nessun documento allegato.</p>}
          <div className="riquadro">
            <p className="tenue">
              Prima di approvare: contatta chi chiede, verifica il documento (per esempio con l'ufficio di stato civile o il reparto), prova a raggiungere il proprietario.
            </p>
            {c.stato === 'richiesta' ? (
              <button className="primario" onClick={() => azione(() => api.avviaVerifica(c.id))}>
                Prendo in carico la verifica
              </button>
            ) : c.verificatoDaMe ? (
              <>
                <label>
                  Nota (obbligatoria per respingere)
                  <textarea rows={2} value={note[c.id] ?? ''} onChange={(e) => setNote({ ...note, [c.id]: e.target.value })} />
                </label>
                <button className="primario" onClick={() => azione(() => api.approva(c.id, note[c.id] || undefined))}>
                  Approva: inizia l'attesa ({c.ambito === 'emergenza' ? '72 ore' : '14 giorni'})
                </button>
                <button className="secondario" onClick={() => azione(() => api.respingi(c.id, note[c.id] ?? ''))}>
                  Respingi
                </button>
              </>
            ) : (
              <p className="tenue">In verifica da un altro operatore.</p>
            )}
          </div>
        </div>
      ))}
      <OperatoreCarte />
      <Provenienze />
      <Catalogo />
      {altri.length > 0 && (
        <>
          <h2>Storico</h2>
          <ul className="voci">
            {altri.map((c) => (
              <li key={c.id} className="voce aperta">
                <span className="titolo">
                  {c.proprietario.nome} – {c.ambito}
                </span>
                <span className="tenue">
                  {STATI[c.stato]}
                  {c.stato === 'in-attesa' && c.attesaFinoAl && ` fino al ${data(c.attesaFinoAl)}`}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

const STATO_CLIENTE: Record<ClienteAndamento['stato'], string> = {
  prova: 'In prova',
  attivo: 'Attivo',
  'a-vita': 'A vita',
  'in-ritardo': 'Pagamento in ritardo',
  'famiglia-coperto': 'Coperto da Famiglia',
  grazia: 'Scaduto, in grazia',
  scaduto: 'Scaduto',
};
const PIANO: Record<string, string> = { essenziale: 'Essenziale', famiglia: 'Famiglia', vita: 'A vita' };
const breve = (s: string | null) => (s ? new Date(s).toLocaleDateString('it-CH', { day: 'numeric', month: 'short' }) : '');
const chf = (n: number) => `CHF ${n.toLocaleString('de-CH')}`;

/** Andamento commerciale: iscritti, piani, prove in scadenza, rinnovi. Lo stesso riepilogo arriva ogni mattina per e-mail. */
function Andamento() {
  const [a, setA] = useState<DatiAndamento | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const carica = useCallback(() => {
    setErrore(null);
    api.andamento().then(setA).catch((e: Error) => setErrore(e.message));
  }, []);
  useEffect(carica, [carica]);
  if (errore) return <p className="avviso">Andamento non disponibile: {errore}</p>;
  if (!a) return <p className="tenue">Carico l'andamento…</p>;
  const p = a.piani;
  const paganti = p.essenziale + p.famiglia + p.vita;
  return (
    <section className="andamento">
      <div className="andamento-testa">
        <h2>Andamento</h2>
        <button className="secondario" onClick={carica}>
          Aggiorna
        </button>
      </div>
      <div className="cifre">
        <Cifra n={a.iscritti.oggi} etichetta="iscritti oggi" />
        <Cifra n={a.iscritti.settimana} etichetta="in 7 giorni" />
        <Cifra n={a.iscritti.totale} etichetta="in tutto" nota={a.iscritti.comeFiducia ? `${a.iscritti.comeFiducia} come persona di fiducia` : undefined} />
        <Cifra n={p.prova} etichetta="in prova" />
        <Cifra n={paganti} etichetta="paganti" nota={`${p.essenziale} Essenziale · ${p.famiglia} Famiglia · ${p.vita} a vita`} />
        <Cifra n={chf(a.valore.ricorrenteAnnuoChf)} etichetta="rinnovi annui" nota={a.valore.vitaChf ? `+ ${chf(a.valore.vitaChf)} piani a vita` : undefined} />
      </div>
      {(p.inRitardo > 0 || p.grazia > 0 || p.disdetti > 0 || a.carte.daSpedire > 0 || a.aperture.daVerificare > 0) && (
        <p className="avviso">
          {[
            p.inRitardo && `${p.inRitardo} con pagamento in ritardo`,
            p.disdetti && `${p.disdetti} hanno disattivato il rinnovo`,
            p.grazia && `${p.grazia} scaduti nei 90 giorni di grazia`,
            a.carte.daSpedire && (a.carte.carteDaSpedire === 1 ? '1 Carta da spedire' : `${a.carte.carteDaSpedire} Carte da spedire`),
            a.aperture.daVerificare && `${a.aperture.daVerificare} richieste di apertura da verificare`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      <Clienti
        titolo={`Prove che finiscono entro 7 giorni (${a.proveInScadenza.length})`}
        spiegazione="Persone da contattare: chi ha già riempito la cassaforte è il più propenso a scegliere un piano."
        vuoto="Nessuna prova in scadenza questa settimana."
        righe={a.proveInScadenza}
        colonnaData="Fine prova"
      />
      {a.rinnovi.length > 0 && <Clienti titolo={`Rinnovi entro 30 giorni (${a.rinnovi.length})`} righe={a.rinnovi} colonnaData="Rinnovo" />}
      {a.inGrazia.length > 0 && (
        <Clienti
          titolo={`Scaduti da ricontattare (${a.inGrazia.length})`}
          spiegazione="Possono ancora leggere la cassaforte e rinnovare: dopo 90 giorni non si possono più chiedere aperture."
          righe={a.inGrazia}
          colonnaData="Scaduto il"
        />
      )}
      <Sito s={a.sito} />
      <Avvio s={a.avvio} />
      <Clienti titolo="Ultimi iscritti" righe={a.ultimiIscritti} colonnaData="Iscritto il" dataIscrizione />
      <p className="tenue">
        Regali: {a.regali.codiciVenduti} pagati ({chf(a.regali.incassoChf)}), {a.regali.codiciAttivati} attivati{a.regali.daIncassareChf > 0 && `, ${chf(a.regali.daIncassareChf)} di fatture da incassare`}. Ogni mattina alle 8 ricevi questo
        riepilogo per e-mail.
      </p>
    </section>
  );
}

const NOME_DISPOSITIVO: Record<string, string> = {
  iphone: 'iPhone',
  ipad: 'iPad',
  android: 'Android',
  'mac-safari': 'Mac, Safari',
  'mac-chrome': 'Mac, Chrome',
  'mac-altro': 'Mac, altro browser',
  windows: 'Windows',
  altro: 'Altro',
};
const FASE_AVVIO = { passkey: 'passkey', cassaforte: 'cassaforte da creare', vuota: 'cassaforte vuota' } as const;

const NOME_PROVENIENZA: Record<string, string> = {
  diretto: 'Indirizzo scritto (radio, passaparola, WhatsApp)',
  ricerca: 'Google e altri motori di ricerca',
  facebook: 'Facebook e Instagram',
  linkedin: 'LinkedIn',
  app: "Dall'app",
  'altro-sito': 'Altri siti',
};
const NOME_PAGINA: Record<string, string> = {
  home: 'Pagina principale',
  inizia: 'Come cominciare',
  professionisti: 'Professionisti',
  regalo: 'Regalo',
  privacy: 'Privacy',
  condizioni: "Condizioni d'uso",
  'note-legali': 'Note legali',
  'guida-pdf': 'Guida PDF scaricata',
};

/** Visite al sito memoriae.ch: dicono se la radio e gli altri canali portano gente, anche se poi nessuno si iscrive. */
function Sito({ s }: { s: StatoVisite }) {
  const giornoBreve = (g: string) => new Date(`${g}T12:00:00`).toLocaleDateString('it-CH', { weekday: 'short', day: 'numeric', month: 'short' });
  const max = Math.max(1, ...s.perOra);
  const fasce = s.perOra.map((n, h) => ({ h, n })).filter((x) => x.h >= 6 && x.h <= 23);
  return (
    <div className="riquadro">
      <h3>Visite al sito memoriae.ch, ultimi {s.giorni} giorni</h3>
      <p className="tenue">
        Conteggi anonimi, senza cookie. Una visita è una persona che arriva sul sito (anche tu, se lo apri); le pagine sono tutte quelle che guarda.
      </p>
      {s.visite === 0 ? (
        <p className="tenue">Ancora nessuna visita contata: i conteggi partono da questo aggiornamento.</p>
      ) : (
        <>
          <div className="tabella-scorre">
            <table className="tabella compatta">
              <thead>
                <tr>
                  <th>Giorno</th>
                  <th>Visite</th>
                  <th>Pagine</th>
                </tr>
              </thead>
              <tbody>
                {s.perGiorno.map((g) => (
                  <tr key={g.giorno}>
                    <td>{giornoBreve(g.giorno)}</td>
                    <td>{g.visite || ''}</td>
                    <td>{g.pagine || ''}</td>
                  </tr>
                ))}
                <tr>
                  <td>
                    <strong>Totale</strong>
                  </td>
                  <td>
                    <strong>{s.visite}</strong>
                  </td>
                  <td>
                    <strong>{s.pagine}</strong>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <h4>Da dove arrivano</h4>
          <ul className="elenco-semplice">
            {s.perProvenienza.map((p) => (
              <li key={p.provenienza}>
                {NOME_PROVENIENZA[p.provenienza] ?? `Collegamento «${p.provenienza}»`}: <strong>{p.visite}</strong>
              </li>
            ))}
          </ul>
          <h4>A che ora (gli spot vanno in onda soprattutto tra le 7 e le 11:30)</h4>
          <div className="ore" role="img" aria-label="Visite per ora del giorno">
            {fasce.map((x) => (
              <div key={x.h} className="ora" title={`${x.h}:00–${x.h}:59: ${x.n} visite`}>
                <div className="barra-ora" style={{ height: `${(x.n / max) * 100}%` }} />
                <span>{x.h}</span>
              </div>
            ))}
          </div>
          <h4>Pagine più viste</h4>
          <ul className="elenco-semplice">
            {s.perPagina.map((p) => (
              <li key={p.pagina}>
                {NOME_PAGINA[p.pagina] ?? p.pagina}: <strong>{p.viste}</strong>
              </li>
            ))}
          </ul>
          <h4>Con che cosa</h4>
          <ul className="elenco-semplice">
            {s.perDispositivo.map((d) => (
              <li key={d.dispositivo}>
                {NOME_DISPOSITIVO[d.dispositivo] ?? d.dispositivo}: <strong>{d.visite}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** Dove si fermano le persone che provano ad attivare MEMORIAE, e chi è rimasto a metà. */
function Avvio({ s }: { s: StatoAvvio }) {
  const colonne: [PassoAvvio, string][] = [
    ['benvenuto', 'Aprono'],
    ['modulo', '«Crea»'],
    ['passkey', 'Passkey'],
    ['errore', 'Errori'],
    ['creata', 'Create'],
  ];
  return (
    <div className="riquadro">
      <h3>Attivazione negli ultimi {s.giorni} giorni</h3>
      <p className="tenue">
        Conteggi anonimi, per dispositivo: quanti <strong>aprono</strong> l'app, premono <strong>«Crea»</strong>, arrivano alla <strong>passkey</strong>, hanno un{' '}
        <strong>errore</strong> e hanno la cassaforte <strong>creata</strong>.
      </p>
      {s.perDispositivo.length === 0 ? (
        <p className="tenue">Ancora nessun dato: i conteggi partono da questo aggiornamento.</p>
      ) : (
        <div className="tabella-scorre">
          <table className="tabella compatta">
            <thead>
              <tr>
                <th>Dispositivo</th>
                {colonne.map(([k, t]) => (
                  <th key={k}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.perDispositivo.map((r) => (
                <tr key={r.dispositivo}>
                  <td>{NOME_DISPOSITIVO[r.dispositivo] ?? r.dispositivo}</td>
                  {colonne.map(([k]) => (
                    <td key={k}>{r.passi[k] || ''}</td>
                  ))}
                </tr>
              ))}
              <tr>
                <td>
                  <strong>Totale</strong>
                </td>
                {colonne.map(([k]) => (
                  <td key={k}>
                    <strong>{s.totali[k]}</strong>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <h3>Rimasti a metà, ultimi 30 giorni ({s.aMeta.length})</h3>
      <p className="tenue">
        Hanno lasciato nome ed e-mail ma non hanno finito. Dopo 3 giorni ricevono da soli un'unica e-mail di aiuto; una tua parola di persona vale di più.
      </p>
      {s.aMeta.length === 0 ? (
        <p className="tenue">Nessuno: tutti quelli che hanno cominciato sono arrivati in fondo.</p>
      ) : (
        <div className="tabella-scorre">
          <table className="tabella compatta">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Iniziato</th>
                <th>Fermo a</th>
                <th>Aiuto</th>
              </tr>
            </thead>
            <tbody>
              {s.aMeta.map((u) => (
                <tr key={u.email}>
                  <td>
                    {u.nome}
                    <br />
                    <a href={`mailto:${u.email}`}>{u.email}</a>
                  </td>
                  <td>{breve(u.iscrittoIl)}</td>
                  <td>{FASE_AVVIO[u.fase]}</td>
                  <td>{u.aiutoInviato ? 'e-mail mandata' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Cifra({ n, etichetta, nota }: { n: number | string; etichetta: string; nota?: string }) {
  return (
    <div className="cifra">
      <strong>{n}</strong>
      <span>{etichetta}</span>
      {nota && <small>{nota}</small>}
    </div>
  );
}

function Clienti(props: { titolo: string; spiegazione?: string; vuoto?: string; righe: ClienteAndamento[]; colonnaData: string; dataIscrizione?: boolean }) {
  return (
    <div className="riquadro">
      <h3>{props.titolo}</h3>
      {props.spiegazione && <p className="tenue">{props.spiegazione}</p>}
      {props.righe.length === 0 ? (
        <p className="tenue">{props.vuoto ?? 'Nessuno.'}</p>
      ) : (
        <div className="tabella-scorre">
          <table className="tabella compatta">
            <thead>
              <tr>
                <th>Nome</th>
                <th>{props.colonnaData}</th>
                <th>Stato</th>
                <th>Cassaforte</th>
                <th>Da</th>
              </tr>
            </thead>
            <tbody>
              {props.righe.map((c) => (
                <tr key={c.email}>
                  <td>
                    {c.nome}
                    <br />
                    <a href={`mailto:${c.email}`}>{c.email}</a>
                  </td>
                  <td>{breve(props.dataIscrizione ? c.iscrittoIl : c.data)}</td>
                  <td>
                    {STATO_CLIENTE[c.stato]}
                    {c.piano && c.stato !== 'prova' && c.stato !== 'a-vita' ? ` · ${PIANO[c.piano] ?? c.piano}` : ''}
                    {c.disdetto ? ' · non rinnova' : ''}
                  </td>
                  <td>{c.voci || c.persone ? `${c.voci} voci · ${c.persone} pers.` : 'vuota'}</td>
                  <td>{c.da ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const giorno = (s: string) => new Date(s).toLocaleDateString('it-CH', { day: 'numeric', month: 'long', year: 'numeric' });

/** Schede del catalogo la cui pagina ufficiale è cambiata o non risponde: le ricontrolla l'operatore. */
/** Quante persone si sono iscritte dal collegamento di ogni fiduciaria, notaio o campagna. */
function Provenienze() {
  const [righe, setRighe] = useState<{ da: string; iscritti: number; ultimo: string }[] | null>(null);
  useEffect(() => {
    api.provenienze().then((r) => setRighe(r.provenienze)).catch(() => setRighe([]));
  }, []);
  if (!righe) return null;
  return (
    <section className="riquadro">
      <h2>Da dove arrivano</h2>
      <p className="tenue">
        Ogni fiduciaria o notaio ha il suo collegamento, per esempio <strong>memoriae.ch/?da=rossi</strong>: qui vedi quante persone si sono iscritte da
        ciascuno.
      </p>
      {righe.length === 0 ? (
        <p className="tenue">Ancora nessuna iscrizione da un collegamento personale.</p>
      ) : (
        <table className="tabella">
          <thead>
            <tr>
              <th>Collegamento</th>
              <th>Iscritti</th>
              <th>Ultimo</th>
            </tr>
          </thead>
          <tbody>
            {righe.map((r) => (
              <tr key={r.da}>
                <td>{r.da}</td>
                <td>{r.iscritti}</td>
                <td>{new Date(r.ultimo).toLocaleDateString('it-CH')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Catalogo() {
  const [schede, setSchede] = useState<SchedaDaRicontrollare[] | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const carica = useCallback(() => {
    api.catalogoDaRicontrollare().then((r) => setSchede(r.daRicontrollare)).catch((e: Error) => setErrore(e.message));
  }, []);
  useEffect(carica, [carica]);
  if (!schede) return null;
  return (
    <>
      <h2>Catalogo da ricontrollare ({schede.length})</h2>
      {schede.length === 0 && <p className="tenue">Tutte le pagine ufficiali sono come all'ultima verifica.</p>}
      {schede.map((x) => (
        <div key={x.slug} className="riquadro">
          <p>
            <strong>{x.nome}</strong>{' '}
            <span className="pillola chiara">{x.stato === 'irraggiungibile' ? 'Pagina non raggiungibile' : 'Pagina cambiata'}</span>
          </p>
          <p className="tenue">
            {x.controllataIl && `Controllo del ${giorno(x.controllataIl)}. `}
            {x.verificatoIl && `Ultima verifica: ${giorno(x.verificatoIl)}.`}
          </p>
          {x.fonte && (
            <p>
              <a href={x.fonte} target="_blank" rel="noreferrer noopener">
                Apri la pagina ufficiale
              </a>
            </p>
          )}
          <p className="tenue">
            Confronta la pagina con le istruzioni della scheda. Se le istruzioni vanno cambiate, segnalalo a chi cura il catalogo prima di confermare.
          </p>
          <button
            className="secondario"
            onClick={() =>
              api
                .schedaRicontrollata(x.slug)
                .then(carica)
                .catch((e: Error) => setErrore(e.message))
            }
          >
            Ricontrollata: le istruzioni sono ancora giuste
          </button>
        </div>
      ))}
      {errore && <p className="avviso">{errore}</p>}
    </>
  );
}
