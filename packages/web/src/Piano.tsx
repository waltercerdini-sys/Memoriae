import { useEffect, useState } from 'react';
import { dimenticaPianoScelto, pianoScelto } from './pianoScelto';
import { api, type OffertaPiano, type OffertaVita, type StatoPiano } from './api';

const data = (s: string) => new Date(s).toLocaleDateString('it-CH', { day: 'numeric', month: 'long', year: 'numeric' });
const giorni = (s: string) => Math.max(0, Math.ceil((new Date(s).getTime() - Date.now()) / 86_400_000));

/** Riga breve sotto il titolo della cassaforte. */
export function RigaPiano({
  st,
  onApri,
  perConto = [],
  cassaforteVuota = false,
}: {
  st: StatoPiano | null;
  onApri: () => void;
  /** Di chi si è persona di fiducia o destinatario. */
  perConto?: string[];
  cassaforteVuota?: boolean;
}) {
  if (!st) return null;
  // Chi è solo persona di fiducia (cassaforte personale vuota): aiutare è gratuito, la prova è un'offerta in più.
  if (perConto.length > 0 && cassaforteVuota && !st.copertoDa && st.stato !== 'attivo' && st.stato !== 'in-ritardo') {
    const chi = perConto.length === 1 ? perConto[0] : `${perConto.slice(0, -1).join(', ')} e ${perConto[perConto.length - 1]}`;
    return (
      <div className="riquadro solo-fiducia">
        <p>
          <strong>Sei persona di fiducia di {chi}: per te è gratuito, ora e in futuro.</strong>
        </p>
        <p className="tenue">
          {st.stato === 'prova'
            ? `Se vuoi, puoi usare anche tu una tua cassaforte: è gratis ancora per ${giorni(st.provaFinoAl)} giorni.`
            : 'La tua cassaforte personale non è attiva. Come persona di fiducia non cambia nulla.'}{' '}
          <button className="link" onClick={onApri}>
            {st.stato === 'prova' ? 'Scopri di più' : 'Attivala'}
          </button>
        </p>
      </div>
    );
  }
  const testo =
    st.stato === 'prova'
      ? `Prova gratuita: ancora ${giorni(st.provaFinoAl)} giorni.`
      : st.stato === 'grazia'
        ? `Piano scaduto: la protezione resta attiva fino al ${data(st.graziaFinoAl!)}. Per aggiungere o modificare serve un piano.`
        : st.stato === 'scaduto'
          ? 'Piano scaduto: le tue persone di fiducia non possono più chiedere l\'apertura.'
          : st.stato === 'in-ritardo'
          ? 'Il rinnovo non è andato a buon fine: aggiorna il metodo di pagamento.'
          : st.copertoDa
            ? `Incluso nel piano Famiglia di ${st.copertoDa}.`
            : st.aVita
              ? 'MEMORIAE a vita: nessuna scadenza.'
              : st.rinnovoAutomatico
              ? `Piano ${st.piano === 'famiglia' ? 'Famiglia' : 'Essenziale'} attivo.`
              : `Piano valido fino al ${data(st.validoFinoAl!)}, senza rinnovo.`;
  return (
    <p className={st.stato === 'scaduto' || st.stato === 'grazia' || st.stato === 'in-ritardo' ? 'avviso' : 'tenue'}>
      {testo}{' '}
      <button className="link" onClick={onApri}>
        {st.stato === 'prova' ? 'Attiva MEMORIAE' : st.stato === 'scaduto' || st.stato === 'grazia' ? 'Scegli un piano' : 'Il tuo piano'}
      </button>
    </p>
  );
}

const CHIAVE_TRAGUARDI = 'memoriae-traguardi-visti';
const CHIAVE_ULTIMO = 'memoriae-invito-attivare';
const SETTIMANA = 7 * 86_400_000;
type Traguardo = 'persona' | 'voci' | 'lettera';
const leggi = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const scrivi = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // Archivio del browser non disponibile: il riquadro tornerà la prossima volta, non è grave.
  }
};

/** Quale traguardo festeggiare (il primo non ancora visto), oppure nessuno. */
export function traguardoDaMostrare(c: { voci: number; persone: number; lettere: number }, visti: string[], ultimo: number | null, ora = Date.now()): Traguardo | null {
  if (ultimo && ora - ultimo < SETTIMANA) return null; // al massimo un riquadro a settimana
  const raggiunti: Traguardo[] = [];
  if (c.persone >= 1) raggiunti.push('persona');
  if (c.voci >= 5) raggiunti.push('voci');
  if (c.lettere >= 1) raggiunti.push('lettera');
  return raggiunti.find((t) => !visti.includes(t)) ?? null;
}

/**
 * Durante la prova, dopo un traguardo, un riquadro gentile che propone di attivare MEMORIAE.
 * Si chiude con un tocco, al massimo uno a settimana, mai mentre si scrive.
 */
export function InvitoAttivare(p: { st: StatoPiano | null; voci: number; persone: number; lettere: number; onApri: () => void }) {
  const [chiuso, setChiuso] = useState(false);
  const [mostrato] = useState(() => {
    const visti = (leggi(CHIAVE_TRAGUARDI) ?? '').split(',').filter(Boolean);
    const u = Number(leggi(CHIAVE_ULTIMO)) || null;
    return { visti, ultimo: u };
  });
  if (!p.st || p.st.stato !== 'prova' || chiuso) return null;
  const t = traguardoDaMostrare(p, mostrato.visti, mostrato.ultimo);
  if (!t) return null;
  const testo =
    t === 'persona'
      ? 'Hai scelto la tua prima persona di fiducia.'
      : t === 'voci'
        ? `Hai già messo al sicuro ${p.voci} voci.`
        : 'Hai scritto la tua prima lettera.';
  const ricorda = () => {
    scrivi(CHIAVE_TRAGUARDI, [...mostrato.visti, t].join(','));
    scrivi(CHIAVE_ULTIMO, String(Date.now()));
    setChiuso(true);
  };
  return (
    <div className="riquadro invito-attivare" role="note">
      <p>
        {testo} Quando vuoi, puoi attivare MEMORIAE: i giorni di prova restano tuoi.
      </p>
      <div className="azioni">
        <button
          className="secondario"
          onClick={() => {
            ricorda();
            p.onApri();
          }}
        >
          Attiva MEMORIAE
        </button>
        <button className="link" onClick={ricorda}>
          Più tardi
        </button>
      </div>
    </div>
  );
}

/** Lo stato in una frase sola, grande e colorata: si capisce a colpo d'occhio se c'è da fare qualcosa. */
function StatoGrande({ st, nomePiano }: { st: StatoPiano; nomePiano?: string }) {
  let tono: 'ok' | 'attenzione' | 'fermo';
  let titolo: string;
  let sotto: string;
  if (st.stato === 'prova') {
    const g = giorni(st.provaFinoAl);
    tono = g <= 7 ? 'attenzione' : 'ok';
    titolo = g <= 7 ? `Mancano ${g === 1 ? '1 giorno' : `${g} giorni`} alla fine della prova` : `Prova gratuita: ancora ${g} giorni`;
    sotto = `Fino al ${data(st.provaFinoAl)} · tutte le funzioni · nessun pagamento`;
  } else if (st.stato === 'grazia') {
    tono = 'attenzione';
    titolo = `Protezione attiva fino al ${data(st.graziaFinoAl!)}`;
    sotto =
      'Il piano è scaduto: puoi leggere tutto e le tue persone di fiducia restano pronte, ma per aggiungere o modificare serve un piano. ' +
      'Dopo quella data non potranno più chiedere l\'apertura.';
  } else if (st.stato === 'scaduto') {
    tono = 'fermo';
    titolo = 'Il piano è scaduto';
    sotto = `Le tue persone di fiducia non possono più chiedere l'apertura. Il contenuto verrà cancellato il ${data(st.svuotataIl!)}: scegli un piano per tenerlo.`;
  } else if (st.stato === 'in-ritardo') {
    tono = 'attenzione';
    titolo = 'Il rinnovo non è andato a buon fine';
    sotto = 'Aggiorna il metodo di pagamento qui sotto: intanto tutto continua a funzionare.';
  } else if (st.aVita) {
    tono = 'ok';
    titolo = '✓ MEMORIAE a vita';
    sotto = 'Nessuna scadenza e nessun rinnovo: resta attiva finché vivi e, dopo, finché le tue persone di fiducia hanno ricevuto tutto.';
  } else if (st.copertoDa) {
    tono = 'ok';
    titolo = '✓ Incluso nel piano Famiglia';
    sotto = `Il piano è di ${st.copertoDa}${st.validoFinoAl ? `, valido fino al ${data(st.validoFinoAl)}` : ''}.`;
  } else {
    tono = 'ok';
    titolo = `✓ Piano ${nomePiano ?? ''} attivo`;
    sotto = st.validoFinoAl ? `Pagato fino al ${data(st.validoFinoAl)}` : 'Pagato';
  }
  return (
    <div className={`stato-piano ${tono}`} role="status">
      <p className="stato-titolo">{titolo}</p>
      <p>{sotto}</p>
    </div>
  );
}

/** Il tuo piano: prezzi, pagamento con TWINT o carta, piano Famiglia. */
export function Piano({ onIndietro }: { onIndietro: () => void }) {
  // Il piano scelto sul sito va in cima, in evidenza; poi non serve più ricordarlo.
  const [scelto] = useState(() => pianoScelto());
  useEffect(() => dimenticaPianoScelto(), []);
  const [st, setSt] = useState<StatoPiano | null>(null);
  const [offerte, setOfferte] = useState<OffertaPiano[]>([]);
  const [vita, setVita] = useState<OffertaVita | null>(null);
  const [prova, setProva] = useState(false);
  const [aperti, setAperti] = useState(true);
  const [email, setEmail] = useState('');
  const [errore, setErrore] = useState<string | null>(null);
  const [esito, setEsito] = useState<string | null>(null);
  const [occupato, setOccupato] = useState(false);

  const carica = async () => {
    const [s, p] = await Promise.all([api.abbonamento(), api.piani()]);
    setSt(s);
    setOfferte(p.piani);
    setVita(p.vita);
    setProva(p.pagamentoDiProva);
    setAperti(p.pagamentiAttivi !== false);
  };
  useEffect(() => {
    carica().catch((e) => setErrore(e.message));
  }, []);

  async function esegui(fn: () => Promise<void>) {
    setErrore(null);
    setOccupato(true);
    try {
      await fn();
    } catch (e) {
      setErrore((e as Error).message);
    } finally {
      setOccupato(false);
    }
  }

  const vaiA = (url: string) => {
    window.location.href = url;
  };

  if (!st) return <section className="passo">{errore ? <p className="avviso">{errore}</p> : <p className="tenue">Un momento…</p>}</section>;
  const attivo = (st.stato === 'attivo' || st.stato === 'in-ritardo') && !st.copertoDa;
  const sceltoVita = scelto === 'vita';
  const rigaVita = vita && !st.aVita && !st.copertoDa && (
    <div className={`riquadro piano-vita ${sceltoVita ? 'evidenza' : ''}`}>
      {sceltoVita && <p className="etichetta">Il piano che hai scelto</p>}
      <h2>
        {vita.nome} – CHF {vita.chf}, una volta sola
      </h2>
      <p>{vita.descrizione}.</p>
      <p className="tenue">
        IVA inclusa · nessun rinnovo · la cassaforte resta attiva finché vivi e, dopo, finché le tue persone di fiducia hanno ricevuto tutto.
        {attivo && ' Il tuo abbonamento annuale si chiude, senza altri addebiti.'}
      </p>
      <button className={attivo ? 'secondario' : 'primario'} disabled={occupato || !aperti} onClick={() => esegui(async () => vaiA((await api.pagaVita()).url))}>
        {!aperti ? 'Disponibile a breve' : attivo ? 'Passa a MEMORIAE a vita' : 'Paga una volta con TWINT o carta'}
      </button>
    </div>
  );

  return (
    <section className="passo">
      <button className="link indietro" onClick={onIndietro}>
        ‹ Torna alla cassaforte
      </button>
      <h1>Il tuo piano</h1>

      <StatoGrande st={st} nomePiano={offerte.find((o) => o.id === st.piano)?.nome} />
      <button className="primario continua" onClick={onIndietro}>
        {st.stato === 'prova' ? 'Continua la prova gratuita' : 'Torna alla cassaforte'}
      </button>
      {attivo && st.piano && !st.aVita && (
        <p className="tenue">{st.rinnovoAutomatico ? 'Il piano si rinnova da solo ogni anno: ti avvisiamo prima.' : 'Il piano non si rinnova da solo.'}</p>
      )}
      {st.haPortale && (
        <button className="secondario" disabled={occupato} onClick={() => esegui(async () => vaiA((await api.gestisciPagamento()).url))}>
          {st.aVita ? 'Fatture e dati di pagamento' : 'Gestisci pagamento, ricevute e disdetta'}
        </button>
      )}

      {!attivo && !st.copertoDa && (
        <h2 className="titolo-piani">{st.stato === 'prova' ? 'Quando vuoi, attiva MEMORIAE' : 'Scegli un piano per continuare'}</h2>
      )}
      {!aperti && !attivo && !st.copertoDa && <p className="riquadro evidenza">I pagamenti con TWINT e carta saranno disponibili a breve. Intanto usi MEMORIAE gratis, con tutte le funzioni.</p>}
      {aperti && !attivo && !st.copertoDa && st.stato === 'prova' && (
        <p className="riquadro evidenza">
          <strong>Paghi oggi, i giorni di prova restano tuoi:</strong> l'anno pagato parte il {data(st.provaFinoAl)}, quando finisce la prova.
        </p>
      )}
      {sceltoVita && rigaVita}
      {!attivo &&
        !st.copertoDa &&
        [...offerte].sort((a, b) => Number(b.id === scelto) - Number(a.id === scelto)).map((o) => (
          <div key={o.id} className={`riquadro ${o.id === scelto ? 'evidenza' : ''}`}>
            {o.id === scelto && <p className="etichetta">Il piano che hai scelto</p>}
            <h2>
              {o.nome} – CHF {o.chfAnno} all'anno
            </h2>
            <p>{o.descrizione}.</p>
            <p className="tenue">IVA inclusa · si rinnova ogni anno, disdici quando vuoi.</p>
            <button className="primario" disabled={occupato || !aperti} onClick={() => esegui(async () => vaiA((await api.paga(o.id)).url))}>
              {aperti ? 'Paga con TWINT o carta' : 'Disponibile a breve'}
            </button>
          </div>
        ))}

      {!sceltoVita && rigaVita}

      {attivo && st.piano === 'famiglia' && (
        <div className="riquadro">
          <h2>Il secondo adulto</h2>
          <p className="tenue">Avrà la sua cassaforte, separata dalla tua: nessuno dei due vede quella dell'altro.</p>
          {st.famiglia ? (
            <p>
              Incluso: <strong>{st.famiglia}</strong>{' '}
              <button className="link" onClick={() => esegui(async () => { await api.famiglia(null); await carica(); setEsito('Rimosso dal piano.'); })}>
                Rimuovi
              </button>
            </p>
          ) : (
            <form
              className="modulo"
              onSubmit={(e) => {
                e.preventDefault();
                void esegui(async () => {
                  await api.famiglia(email);
                  await carica();
                  setEsito('Fatto: gli abbiamo scritto per invitarlo.');
                });
              }}
            >
              <label>
                E-mail dell'altra persona
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </label>
              <button className="primario" disabled={occupato}>
                Includi nel piano
              </button>
            </form>
          )}
        </div>
      )}

      <p className="tenue">
        Prezzi in franchi, IVA 8,1% inclusa: la fattura arriva per e-mail. Il pagamento avviene sulla pagina sicura del servizio di pagamento:
        MEMORIAE non vede né conserva i dati della tua carta o del tuo conto.
        {prova && ' In questa versione di prova il pagamento è simulato: non si muove denaro.'}
      </p>
      {!st.aVita && (
        <CodiceRegalo
          onAttivato={async (fino) => {
            setEsito(`Regalo attivato: MEMORIAE è tua fino al ${data(fino)}.`);
            setSt(await api.abbonamento());
          }}
        />
      )}
      {esito && <p className="esito">{esito}</p>}
      {errore && <p className="avviso">{errore}</p>}
    </section>
  );
}

/** Solo prove: imita la pagina TWINT del servizio di pagamento. */
export function PagamentoProva({ id }: { id: string }) {
  const [info, setInfo] = useState<{ piano: string; nome: string; chf: number; pagato: boolean; per: string | null } | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  useEffect(() => {
    api.pagamentoProva(id).then(setInfo).catch((e) => setErrore(e.message));
  }, [id]);
  if (errore) return <p className="avviso">{errore}</p>;
  if (!info) return <p className="tenue">Un momento…</p>;
  return (
    <section className="passo">
      <p className="avviso">Pagina di prova: qui ci sarebbe la pagina sicura di TWINT o della carta. Non si muove denaro.</p>
      <h1>
        MEMORIAE {info.nome}: CHF {info.chf}.–
      </h1>
      <p>{info.piano === 'vita' ? 'Pagamento unico, senza scadenza, Carta MEMORIAE inclusa.' : `Abbonamento annuale${info.per ? ` per ${info.per}` : ''}.`}</p>
      <button
        className="primario"
        disabled={info.pagato}
        onClick={() =>
          api
            .pagaProva(id)
            .then((r) => {
              // A vita: poi l'indirizzo per la Carta inclusa, come farebbe la pagina di Stripe.
              window.location.href = r.ordineCarta ? `/?ordine-carte=${r.ordineCarta}` : '/?pagato=1';
            })
            .catch((e) => setErrore(e.message))
        }
      >
        Paga con TWINT (prova)
      </button>
      <button
        className="link"
        onClick={() => {
          window.location.href = '/?pagato=0';
        }}
      >
        Annulla
      </button>
    </section>
  );
}

/** «Hai un codice regalo?»: si scrive il codice ricevuto e si attiva un anno di MEMORIAE. */
function CodiceRegalo(p: { onAttivato: (fino: string) => Promise<void> }) {
  const [aperto, setAperto] = useState(false);
  const [codice, setCodice] = useState('');
  const [occupato, setOccupato] = useState(false);
  const [errore, setErrore] = useState<string | null>(null);
  if (!aperto) {
    return (
      <button className="link" onClick={() => setAperto(true)}>
        Hai un codice regalo?
      </button>
    );
  }
  return (
    <form
      className="riquadro"
      onSubmit={async (e) => {
        e.preventDefault();
        setErrore(null);
        setOccupato(true);
        try {
          const r = await api.riscattaRegalo(codice);
          setAperto(false);
          setCodice('');
          await p.onAttivato(r.validoFinoAl);
        } catch (err) {
          setErrore(err instanceof Error ? err.message : 'Il codice non si è attivato');
        } finally {
          setOccupato(false);
        }
      }}
    >
      <label>
        Codice regalo
        <input value={codice} onChange={(e) => setCodice(e.target.value)} placeholder="RG-XXXX-XXXX" autoCapitalize="characters" autoComplete="off" required />
      </label>
      {errore && <p className="avviso">{errore}</p>}
      <button className="primario" type="submit" disabled={occupato || !codice.trim()}>
        {occupato ? 'Un momento…' : 'Attiva il regalo'}
      </button>
    </form>
  );
}
