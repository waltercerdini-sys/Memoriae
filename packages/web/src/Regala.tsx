import { useEffect, useState } from 'react';
import { api } from './api';

/**
 * Pagina pubblica app.memoriae.ch/regala: chi regala (anche una fiduciaria o un notaio, senza cassaforte)
 * compra uno o più anni di MEMORIAE e riceve un codice per ognuno.
 */
export function Regala() {
  const q = new URLSearchParams(window.location.search);
  const ordine = q.get('ordine') ?? q.get('prova');
  if (ordine) return <OrdineRegali id={ordine} diProva={q.has('prova')} />;
  return <FormRegalo />;
}

function FormRegalo() {
  const [prezzo, setPrezzo] = useState(59);
  const [aperti, setAperti] = useState(true);
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [quantita, setQuantita] = useState(1);
  const [occupato, setOccupato] = useState(false);
  const [errore, setErrore] = useState<string | null>(null);
  useEffect(() => {
    api.prezzoRegalo().then((p) => {
      setPrezzo(p.chf);
      setAperti(p.pagamentiAttivi !== false);
    }).catch(() => {});
  }, []);
  return (
    <section className="passo">
      <h1>Regala MEMORIAE</h1>
      <p>
        Un anno di MEMORIAE per mettere in ordine conti, abbonamenti, documenti e volontà, e scegliere le persone di fiducia. Per ogni regalo
        ricevi un codice da mettere in un biglietto o da mandare per e-mail.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setErrore(null);
          setOccupato(true);
          try {
            window.location.href = (await api.ordinaRegali({ nome: nome.trim(), email: email.trim(), quantita })).url;
          } catch (err) {
            setErrore(err instanceof Error ? err.message : 'Non è stato possibile continuare');
            setOccupato(false);
          }
        }}
      >
        <label>
          Il tuo nome (o quello dello studio)
          <input value={nome} onChange={(e) => setNome(e.target.value)} required maxLength={120} autoComplete="name" />
        </label>
        <label>
          La tua e-mail (qui ricevi i codici)
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </label>
        <label>
          Quanti regali?
          <input type="number" min={1} max={50} value={quantita} onChange={(e) => setQuantita(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
        </label>
        <p className="riquadro evidenza">
          <strong>Totale: CHF {quantita * prezzo}, IVA inclusa</strong> ({quantita === 1 ? 'un anno' : `${quantita} anni, uno per persona`}, piano Essenziale). Si paga una volta,
          con TWINT o con carta; nessun rinnovo automatico.
        </p>
        {!aperti && (
          <p className="avviso">
            I regali si possono comprare a breve, appena sono attivi i pagamenti con TWINT e carta. Per un ordine da uno studio scrivi a info@memoriae.ch.
          </p>
        )}
        {errore && <p className="avviso">{errore}</p>}
        <button className="primario" type="submit" disabled={occupato || !aperti}>
          {!aperti ? 'Disponibile a breve' : occupato ? 'Un momento…' : 'Continua con il pagamento'}
        </button>
      </form>
      <p className="tenue">
        Chi riceve il regalo apre il collegamento, crea la propria cassaforte con il telefono o il computer e il regalo si attiva automaticamente. Tu non vedi nulla del
        contenuto della sua cassaforte e non diventi sua persona di fiducia.
      </p>
    </section>
  );
}

function OrdineRegali(p: { id: string; diProva: boolean }) {
  const [o, setO] = useState<Awaited<ReturnType<typeof api.ordineRegali>> | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [copiato, setCopiato] = useState<string | null>(null);
  useEffect(() => {
    let fermo = false;
    let tentativi = 0;
    const leggi = async () => {
      try {
        const r = await api.ordineRegali(p.id);
        if (fermo) return;
        setO(r);
        // Dopo il pagamento il fornitore avvisa il server in pochi secondi: si riprova per un minuto.
        if (!r.pagato && !p.diProva && tentativi++ < 20) setTimeout(leggi, 3000);
      } catch (e) {
        if (!fermo) setErrore(e instanceof Error ? e.message : 'Ordine non trovato');
      }
    };
    void leggi();
    return () => {
      fermo = true;
    };
  }, [p.id, p.diProva]);

  if (errore) return <p className="avviso">{errore}</p>;
  if (!o) return <p>Un momento…</p>;
  if (!o.pagato) {
    return (
      <section className="passo">
        <h1>Regala MEMORIAE</h1>
        {p.diProva ? (
          <>
            <p className="riquadro evidenza">Pagamento di prova: nessun denaro si muove. Totale CHF {o.chf}.</p>
            <button
              className="primario"
              onClick={async () => {
                await api.pagaRegaliProva(p.id);
                setO(await api.ordineRegali(p.id));
              }}
            >
              Paga (prova)
            </button>
          </>
        ) : (
          <p>Stiamo ricevendo la conferma del pagamento…</p>
        )}
      </section>
    );
  }
  return (
    <section className="passo">
      <h1>Grazie: {o.quantita === 1 ? 'ecco il tuo regalo' : `ecco i tuoi ${o.quantita} regali`}</h1>
      <p>
        Ogni codice vale un anno di MEMORIAE per una persona. Li abbiamo mandati anche a <strong>{o.email}</strong>.
      </p>
      <ul className="codici-regalo">
        {o.codici.map((c) => (
          <li key={c.codice}>
            <span className="codice-regalo">{c.codice}</span>
            {c.usato ? (
              <span className="tenue">già usato</span>
            ) : (
              <button
                className="link"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(c.collegamento);
                    setCopiato(c.codice);
                  } catch {
                    setCopiato(null);
                  }
                }}
              >
                {copiato === c.codice ? 'Collegamento copiato' : 'Copia il collegamento'}
              </button>
            )}
          </li>
        ))}
      </ul>
      <h2>Come si usa</h2>
      <ol>
        <li>Scrivi il codice in un biglietto, oppure manda il collegamento per e-mail o WhatsApp.</li>
        <li>Chi lo riceve va su memoriae.ch/regalo e scrive il codice (oppure apre il collegamento), poi crea la propria cassaforte: il regalo si attiva automaticamente.</li>
        <li>Da quel momento ha un anno di MEMORIAE, senza dare nessun dato di pagamento.</li>
      </ol>
    </section>
  );
}
