import { useCallback, useEffect, useState } from 'react';
import { api, type OrdineFattura } from './api';
import { apriPerStampa, esc } from './stampa';

const giorno = (s: string) => new Date(s).toLocaleDateString('it-CH', { day: 'numeric', month: 'long', year: 'numeric' });
const chf = (n: number) => `CHF ${n.toLocaleString('de-CH')}`;

/**
 * Regali su fattura: uno studio ordina i codici per e-mail (info@), l'operatore li crea qui.
 * I codici valgono subito; il pagamento della fattura si segna dopo. Quelli non usati si possono bloccare.
 */
export function RegaliFattura() {
  const [dati, setDati] = useState<{ chfCadauno: number; ordini: OrdineFattura[] } | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const [esito, setEsito] = useState<string | null>(null);
  const [aperto, setAperto] = useState<string | null>(null);
  const [nuovo, setNuovo] = useState({ studio: '', email: '', quantita: 5, nota: '', mandaEmail: true });
  const [invio, setInvio] = useState(false);

  const carica = useCallback(() => api.regaliFattura().then(setDati).catch((e: Error) => setErrore(e.message)), []);
  useEffect(() => {
    void carica();
  }, [carica]);

  async function azione(fn: () => Promise<string | void>) {
    setErrore(null);
    setEsito(null);
    try {
      const m = await fn();
      if (m) setEsito(m);
      await carica();
    } catch (e) {
      setErrore((e as Error).message);
    }
  }

  async function crea(e: React.FormEvent) {
    e.preventDefault();
    if (invio) return;
    setInvio(true);
    await azione(async () => {
      const r = await api.nuovoOrdineFattura({ ...nuovo, nota: nuovo.nota || undefined });
      setAperto(r.id);
      setNuovo({ studio: '', email: '', quantita: 5, nota: '', mandaEmail: true });
      return `Creati ${r.codici.length} codici${nuovo.mandaEmail ? `, mandati per e-mail a ${nuovo.email}` : ''}. Ricordati di emettere la fattura.`;
    });
    setInvio(false);
  }

  if (!dati) return errore ? <p className="avviso">Regali su fattura non disponibili: {errore}</p> : null;
  const daIncassare = dati.ordini.filter((o) => !o.fatturaPagataIl).reduce((t, o) => t + o.chf, 0);

  return (
    <section className="andamento">
      <h2>Regali su fattura</h2>
      <p className="tenue">
        Quando uno studio ordina i regali per e-mail: crea qui i codici, emetti la fattura ({chf(dati.chfCadauno)} a codice, IVA inclusa) e segna il pagamento
        quando arriva. I codici valgono subito.
        {daIncassare > 0 && <strong> Da incassare: {chf(daIncassare)}.</strong>}
      </p>
      {errore && <p className="avviso">{errore}</p>}
      {esito && <p className="riquadro">{esito}</p>}

      <form className="riquadro" onSubmit={crea}>
        <h3>Nuovo ordine</h3>
        <label>
          Nome dello studio
          <input required value={nuovo.studio} onChange={(e) => setNuovo({ ...nuovo, studio: e.target.value })} />
        </label>
        <label>
          E-mail del referente
          <input required type="email" value={nuovo.email} onChange={(e) => setNuovo({ ...nuovo, email: e.target.value })} />
        </label>
        <label>
          Quanti codici
          <input required type="number" min={1} max={500} value={nuovo.quantita} onChange={(e) => setNuovo({ ...nuovo, quantita: Number(e.target.value) })} />
        </label>
        <p className="tenue">Totale fattura: {chf(nuovo.quantita * dati.chfCadauno)}</p>
        <label>
          Nota (numero di fattura, accordi)
          <input value={nuovo.nota} onChange={(e) => setNuovo({ ...nuovo, nota: e.target.value })} />
        </label>
        <label className="spunta">
          <input type="checkbox" checked={nuovo.mandaEmail} onChange={(e) => setNuovo({ ...nuovo, mandaEmail: e.target.checked })} /> Manda subito i codici
          per e-mail al referente
        </label>
        <button className="primario" disabled={invio}>
          {invio ? 'Un momento…' : 'Crea i codici'}
        </button>
      </form>

      {dati.ordini.length === 0 && <p className="tenue">Ancora nessun ordine su fattura.</p>}
      {dati.ordini.map((o) => {
        const usati = o.codici.filter((c) => c.usatoIl).length;
        const bloccati = o.codici.filter((c) => c.bloccatoIl && !c.usatoIl).length;
        const validi = o.codici.filter((c) => !c.usatoIl && !c.bloccatoIl);
        return (
          <div key={o.id} className="riquadro">
            <p>
              <strong>{o.studio}</strong> · {o.email} · {giorno(o.creatoIl)}
              <br />
              {o.quantita} codici · {chf(o.chf)} ·{' '}
              {o.fatturaPagataIl ? <span className="pillola">Fattura pagata il {giorno(o.fatturaPagataIl)}</span> : <span className="pillola chiara">Fattura da pagare</span>}
              <br />
              {usati} attivati · {validi.length} ancora da attivare{bloccati > 0 && ` · ${bloccati} bloccati`}
              {o.nota && (
                <>
                  <br />
                  <span className="tenue">{o.nota}</span>
                </>
              )}
            </p>
            <button className="primario" onClick={() => azione(async () => void api.fatturaPagata(o.id, !o.fatturaPagataIl))}>
              {o.fatturaPagataIl ? 'Togli «pagata»' : 'Segna la fattura come pagata'}
            </button>
            <button className="secondario" onClick={() => stampaSchede(o)} disabled={validi.length === 0}>
              Schede regalo da stampare
            </button>
            <button
              className="secondario"
              disabled={validi.length === 0}
              onClick={() => azione(async () => `Mandati ${(await api.mandaCodiciStudio(o.id)).mandati} codici a ${o.email}.`)}
            >
              Rimanda i codici allo studio
            </button>
            <button className="secondario" onClick={() => setAperto(aperto === o.id ? null : o.id)}>
              {aperto === o.id ? 'Nascondi i codici' : 'Mostra i codici'}
            </button>
            {aperto === o.id && (
              <>
                <div className="tabella-scorre">
                  <table className="tabella">
                    <thead>
                      <tr>
                        <th>Codice</th>
                        <th>Stato</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {o.codici.map((c) => (
                        <tr key={c.codice}>
                          <td>{c.codice}</td>
                          <td>{c.usatoIl ? `Attivato il ${giorno(c.usatoIl)}` : c.bloccatoIl ? 'Bloccato' : 'Da attivare'}</td>
                          <td>
                            {!c.usatoIl && (
                              <button className="secondario" onClick={() => azione(async () => void api.bloccaCodici(o.id, !c.bloccatoIl, [c.codice]))}>
                                {c.bloccatoIl ? 'Sblocca' : 'Blocca'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {validi.length > 0 && (
                  <button className="secondario" onClick={() => azione(async () => `Bloccati ${(await api.bloccaCodici(o.id, true)).cambiati} codici.`)}>
                    Blocca tutti i codici non ancora attivati
                  </button>
                )}
              </>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** Una scheda per codice, due per pagina A4: da tagliare e mettere nel biglietto d'auguri. */
function stampaSchede(o: OrdineFattura) {
  const validi = o.codici.filter((c) => !c.usatoIl && !c.bloccatoIl);
  const scheda = (c: OrdineFattura['codici'][number]) => `
<div class="scheda-regalo">
  <p class="marchio">MEMORIAE</p>
  <h1>Un anno di MEMORIAE, in regalo</h1>
  <p class="da">da parte di ${esc(o.studio)}</p>
  <p>La cassaforte digitale svizzera per mettere in ordine account, abbonamenti, documenti e volontà, e scegliere chi potrà accedervi quando servirà.</p>
  <p class="codice">${esc(c.codice)}</p>
  <p><strong>Come si attiva:</strong> apra <strong>memoriae.ch/regalo</strong> e scriva il codice, oppure usi il collegamento qui sotto. Crei la sua cassaforte: il regalo si attiva da solo, senza dati di pagamento.</p>
  <p class="nota">${esc(c.collegamento)}</p>
  <p class="nota">Un anno dal giorno dell'attivazione. Il codice si usa una sola volta. Nessuno, nemmeno chi regala, vede il contenuto della cassaforte.</p>
</div>`;
  const corpo = `
<style>
  .scheda-regalo { border: 1px dashed #888; padding: 14mm 14mm; height: 125mm; margin-bottom: 8mm; page-break-inside: avoid; font-size: 12pt; }
  .scheda-regalo:nth-of-type(2n) { page-break-after: always; }
  .scheda-regalo h1 { font-size: 20pt; margin: 2mm 0; }
  .scheda-regalo .marchio { font: 700 11pt Arial, sans-serif; letter-spacing: 3px; color: #2f6b57; margin: 0; }
  .scheda-regalo .da { font-style: italic; margin-bottom: 4mm; }
  .scheda-regalo .codice { font: 700 24pt 'Courier New', monospace; letter-spacing: 2px; text-align: center; border: 2px solid #2f6b57; padding: 3mm; margin: 5mm 0; }
</style>
${validi.map(scheda).join('')}`;
  apriPerStampa(`Schede regalo – ${o.studio}`, corpo);
}
