import { useMemo, useState } from 'react';
import type { Fornitore } from './api';
import { NOME_CATEGORIA, serviziDaScegliere, totaleAnnuo, trovaAccount, type AccountTrovato, type Categoria, type EsitoLettura, type ServizioDaScegliere } from './elencoPassword';
import { aggiungiVoce, type Voce } from './vault';

export type Fonte = 'mac' | 'windows' | 'iphone' | 'android' | 'altro';

type Gruppo = { titolo: string; passi: string[] };

/** Istruzioni per dispositivo: dentro ogni dispositivo, una lista di passi per ciascun programma. */
export const FONTI: { id: Fonte; nome: string; gruppi: Gruppo[] }[] = [
  {
    id: 'mac',
    nome: 'Mac',
    gruppi: [
      {
        titolo: 'Password salvate in Safari (anche quelle di iPhone e iPad)',
        passi: [
          'Apri l\'app Password: premi Comando ⌘ + barra spaziatrice, scrivi «Password» e premi Invio.',
          'In alto, nel menu File, scegli «Esporta tutte le password in un file…».',
          'Conferma con la password del Mac e salva il file sulla Scrivania.',
        ],
      },
      {
        titolo: 'Password salvate in Chrome',
        passi: [
          'In Chrome tocca i tre puntini ⋮ in alto a destra › «Password e compilazione automatica» › «Gestore delle password di Google».',
          'A sinistra tocca «Impostazioni», poi «Esporta password» › «Scarica file».',
          'Conferma con la password del Mac: il file «Chrome Passwords.csv» finisce nella cartella Download.',
        ],
      },
    ],
  },
  {
    id: 'windows',
    nome: 'PC Windows',
    gruppi: [
      {
        titolo: 'Password salvate in Chrome',
        passi: [
          'In Chrome tocca i tre puntini ⋮ in alto a destra › «Password e compilazione automatica» › «Gestore delle password di Google».',
          'A sinistra tocca «Impostazioni», poi «Esporta password» › «Scarica file».',
          'Conferma con il PIN o la password di Windows: il file «Chrome Passwords.csv» finisce nella cartella Download.',
        ],
      },
      {
        titolo: 'Password salvate in Edge',
        passi: [
          'In Edge tocca i tre puntini ⋯ in alto a destra › «Impostazioni» › «Profili» › «Password».',
          'Accanto a «Password salvate» tocca i tre puntini ⋯ › «Esporta password».',
          'Conferma con il PIN o la password di Windows e salva il file nella cartella Download.',
        ],
      },
    ],
  },
  {
    id: 'iphone',
    nome: 'iPhone o iPad',
    gruppi: [
      {
        titolo: 'Password salvate in Chrome',
        passi: [
          'In Chrome tocca i tre puntini ⋯ in basso › «Gestore delle password».',
          'Tocca l\'ingranaggio ⚙ in alto › «Esporta password» e conferma con il viso o il codice.',
          'Scegli «Salva in File» › «Sul mio iPhone» › «Salva». Poi qui sotto scegli quel file.',
        ],
      },
      {
        titolo: 'Password salvate in Safari',
        passi: [
          'Dall\'iPhone non si possono esportare. Se hai un Mac con lo stesso account Apple, scegli la scheda «Mac»: le password sono le stesse.',
          'Se non hai un Mac, salta questo passo e aggiungi le voci a mano.',
        ],
      },
    ],
  },
  {
    id: 'android',
    nome: 'Android',
    gruppi: [
      {
        titolo: 'Password salvate in Chrome o in Google',
        passi: [
          'In Chrome tocca i tre puntini ⋮ in alto a destra › «Gestore delle password».',
          'Tocca l\'ingranaggio ⚙ in alto › «Esporta password» e conferma con l\'impronta o il PIN.',
          'Salva il file nella cartella Download. Poi qui sotto scegli quel file.',
        ],
      },
    ],
  },
  {
    id: 'altro',
    nome: 'Altri programmi',
    gruppi: [
      {
        titolo: 'Firefox',
        passi: ['Scrivi about:logins nella barra degli indirizzi e premi Invio.', 'Menu ⋯ in alto a destra › «Esporta credenziali».', 'Conferma e salva il file «logins.csv».'],
      },
      {
        titolo: 'Bitwarden',
        passi: ['Apri la cassaforte web di Bitwarden › «Strumenti» › «Esporta cassaforte».', 'Formato: .csv › «Conferma formato».', 'Salva il file.'],
      },
      {
        titolo: 'Un altro gestore di password',
        passi: ['Quasi tutti sanno esportare un file .csv: cerca «Esporta» nelle impostazioni.', 'Basta che contenga una colonna con i siti (URL).'],
      },
    ],
  },
];

/** Il dispositivo da cui si sta guardando la pagina, per aprire subito la scheda giusta. */
export function dispositivoAttuale(ua: string, toccoMultiplo = 0): Fonte {
  if (/iPhone|iPad|iPod/.test(ua)) return 'iphone';
  if (/Android/.test(ua)) return 'android';
  if (/Windows/.test(ua)) return 'windows';
  // iPadOS si presenta come Mac: lo riconosce lo schermo a sfioramento.
  if (/Macintosh|Mac OS X/.test(ua)) return toccoMultiplo > 1 ? 'iphone' : 'mac';
  return 'altro';
}

const chf = (n: number) => `CHF ${n.toLocaleString('de-CH')}`;

/** «Trova tutto»: dall'elenco delle password all'inventario, in pochi minuti. */
export function TrovaTutto(p: { vaultKey: Uint8Array; fornitori: Fornitore[]; voci: Voce[]; onFatto: (aggiunte: number) => Promise<void>; onAnnulla: () => void }) {
  const [fonte, setFonte] = useState<Fonte>(() =>
    typeof navigator === 'undefined' ? 'mac' : dispositivoAttuale(navigator.userAgent, navigator.maxTouchPoints ?? 0),
  );
  const [esito, setEsito] = useState<EsitoLettura | null>(null);
  const [scelti, setScelti] = useState<Set<string>>(new Set());
  const [importi, setImporti] = useState<Record<string, string>>({});
  const [errore, setErrore] = useState<string | null>(null);
  const [avanzamento, setAvanzamento] = useState<{ fatte: number; totale: number } | null>(null);
  // Due strade: scegliere i servizi da un elenco (la più semplice) oppure partire dal file delle password.
  const [modo, setModo] = useState<'scegli' | 'elenco' | 'file'>('scegli');

  const gia = useMemo(() => {
    const s = new Set<string>();
    for (const v of p.voci) {
      if (v.contenuto.fornitore) s.add(v.contenuto.fornitore);
      if (v.contenuto.dominio) s.add(v.contenuto.dominio);
    }
    return s;
  }, [p.voci]);
  const giaPresente = (a: AccountTrovato) => gia.has(a.chiave) || gia.has(a.dominio);

  async function leggi(file: File) {
    setErrore(null);
    try {
      const testo = await file.text();
      const catalogo = p.fornitori.map((f) => ({ slug: f.slug, nome: f.nome, categoria: f.categoria, domini: f.domini }));
      const e = trovaAccount(testo, catalogo);
      setEsito(e);
      setScelti(new Set(e.account.filter((a) => (a.importante || a.categoria === 'abbonamento') && !giaPresente(a)).map((a) => a.chiave)));
    } catch (err) {
      setErrore(err instanceof Error ? err.message : 'Non riesco a leggere il file');
    }
  }

  if (!esito && modo === 'scegli') {
    return (
      <section className="passo">
        <h1>Trova tutto</h1>
        <p>Prepariamo insieme l'elenco dei tuoi account. Scegli come preferisci:</p>
        <button className="scelta-grande" onClick={() => setModo('elenco')}>
          <strong>Scegli da un elenco</strong>
          <span>Tocca i servizi che usi: banche, telefono, cassa malati, posta… Il modo più semplice.</span>
        </button>
        <button className="scelta-grande" onClick={() => setModo('file')}>
          <strong>Parti dalle password salvate</strong>
          <span>Esporti l'elenco delle password dal computer e MEMORIAE trova gli account da solo. Per chi è pratico.</span>
        </button>
        <button className="link" onClick={p.onAnnulla}>
          Annulla
        </button>
      </section>
    );
  }

  if (!esito && modo === 'elenco') {
    return <ScegliDaElenco {...p} giaPresenti={gia} onIndietro={() => setModo('scegli')} />;
  }

  if (!esito) {
    const f = FONTI.find((x) => x.id === fonte)!;
    return (
      <section className="passo">
        <h1>Trova tutto</h1>
        <p>
          In pochi minuti MEMORIAE prepara l'elenco dei tuoi account partendo dall'elenco delle password che il tuo computer già
          conosce. Poi decidi tu cosa tenere.
        </p>
        <div className="riquadro evidenza">
          <p>
            <strong>Le password restano a te.</strong> Il file viene letto qui, sul tuo dispositivo, e non viene mai inviato. MEMORIAE
            tiene solo il nome dei siti e l'indirizzo e-mail con cui entri.
          </p>
        </div>
        <h2>1. Esporta l'elenco delle password</h2>
        <p>Che cosa usi? Abbiamo già scelto il dispositivo da cui stai guardando: cambialo se le password sono altrove.</p>
        <div className="schede" role="tablist">
          {FONTI.map((x) => (
            <button key={x.id} role="tab" aria-selected={fonte === x.id} className={fonte === x.id ? 'attiva' : ''} onClick={() => setFonte(x.id)}>
              {x.nome}
            </button>
          ))}
        </div>
        {f.gruppi.map((g) => (
          <div key={g.titolo}>
            <h3>{g.titolo}</h3>
            <ol>
              {g.passi.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ol>
          </div>
        ))}
        <h2>2. Scegli il file</h2>
        <label className="zona-file">
          <span>Scegli il file esportato (.csv)</span>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void leggi(file);
              e.target.value = '';
            }}
          />
        </label>
        {errore && <p className="avviso">{errore}</p>}
        <button className="link" onClick={() => setModo('scegli')}>
          ‹ Indietro
        </button>
      </section>
    );
  }

  const importanti = esito.account.filter((a) => a.importante);
  const abbonamenti = esito.account.filter((a) => a.categoria === 'abbonamento');
  const daAggiungere = esito.account.filter((a) => scelti.has(a.chiave) && !giaPresente(a));
  const importo = (a: AccountTrovato) => {
    const n = Number((importi[a.chiave] ?? '').replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const totale = totaleAnnuo(abbonamenti.filter((a) => scelti.has(a.chiave)).map(importo));
  const perCategoria = (Object.keys(NOME_CATEGORIA) as Categoria[])
    .map((c) => ({ c, lista: esito.account.filter((a) => a.categoria === c) }))
    .filter((g) => g.lista.length > 0);

  async function aggiungi() {
    setErrore(null);
    setAvanzamento({ fatte: 0, totale: daAggiungere.length });
    try {
      let fatte = 0;
      for (const a of daAggiungere) {
        const chfMese = importo(a);
        await aggiungiVoce(p.vaultKey, {
          tipo: 'account',
          emergenza: false,
          titolo: a.nome,
          note: a.accessi.length ? `Accesso con: ${a.accessi.join(', ')}` : '',
          fornitore: a.fornitore,
          extra: {
            categoria: a.categoria,
            dominio: a.dominio,
            ...(a.accessi.length ? { accessi: a.accessi } : {}),
            ...(chfMese ? { abbonamento: { chfMese } } : {}),
          },
        });
        fatte++;
        setAvanzamento({ fatte, totale: daAggiungere.length });
      }
      await p.onFatto(fatte);
    } catch (err) {
      setErrore(err instanceof Error ? err.message : 'Salvataggio non riuscito');
      setAvanzamento(null);
    }
  }

  return (
    <section className="passo larga">
      <h1>Abbiamo trovato {esito.account.length} account</h1>
      <p>
        <strong>{importanti.length}</strong> sono importanti per i tuoi eredi (banche, posta, assicurazioni…).{' '}
        {abbonamenti.length > 0 && (
          <>
            <strong>{abbonamenti.length}</strong> sono servizi che spesso hanno un abbonamento.
          </>
        )}
      </p>
      <p className="tenue">
        Letto un file di {esito.formato} con {esito.righe} righe. {esito.passwordScartate > 0 && `${esito.passwordScartate} password lette e scartate: nessuna è stata salvata né inviata.`}
      </p>
      {!esito.account.some((a) => a.categoria === 'e-mail') && (
        <p className="avviso">
          Controlla le tue caselle di posta: se leggi la posta con un programma come Mail di Apple, spesso non compaiono in questo elenco.
          Le vedi in Mail › Impostazioni › Account; aggiungi quelle che mancano con «Aggiungi una voce» › Account.
        </p>
      )}

      {perCategoria.map(({ c, lista }) => (
        <details key={c} className="gruppo-account" open={c !== 'altro'}>
          <summary>
            {NOME_CATEGORIA[c]} <span className="tenue">({lista.length})</span>
          </summary>
          <ul className="elenco-account">
            {lista.map((a) => {
              const presente = giaPresente(a);
              return (
                <li key={a.chiave}>
                  <label className="spunta">
                    <input
                      type="checkbox"
                      disabled={presente}
                      checked={presente || scelti.has(a.chiave)}
                      onChange={(e) => {
                        const n = new Set(scelti);
                        if (e.target.checked) n.add(a.chiave);
                        else n.delete(a.chiave);
                        setScelti(n);
                      }}
                    />
                    <span>
                      <b>{a.nome}</b>
                      {a.fornitore && <span className="pillola chiara">istruzioni per gli eredi</span>}
                      <br />
                      <span className="tenue">
                        {presente ? 'Già nella cassaforte' : a.accessi.length ? `Accesso con ${a.accessi.join(', ')}` : a.dominio}
                      </span>
                    </span>
                  </label>
                  {c === 'abbonamento' && scelti.has(a.chiave) && !presente && (
                    <label className="importo">
                      CHF al mese
                      <input
                        inputMode="decimal"
                        placeholder="non lo pago"
                        value={importi[a.chiave] ?? ''}
                        onChange={(e) => setImporti({ ...importi, [a.chiave]: e.target.value })}
                      />
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      ))}

      {totale > 0 && (
        <div className="riquadro evidenza">
          <p>
            Paghi circa <strong>{chf(totale)} all'anno</strong> in abbonamenti. Chi resta dovrà disdirli: ora sono tutti in elenco.
          </p>
        </div>
      )}

      <div className="riquadro">
        <p>Dopo l'importazione cancella il file esportato e svuota il Cestino: contiene le tue password in chiaro.</p>
      </div>
      {errore && <p className="avviso">{errore}</p>}
      <button className="primario" disabled={daAggiungere.length === 0 || !!avanzamento} onClick={aggiungi}>
        {avanzamento
          ? `Cifro e salvo… ${avanzamento.fatte} di ${avanzamento.totale}`
          : daAggiungere.length === 1
            ? 'Aggiungi 1 voce alla cassaforte'
            : `Aggiungi ${daAggiungere.length} voci alla cassaforte`}
      </button>
      <button className="link" onClick={() => setEsito(null)}>
        Scegli un altro file
      </button>
      <button className="link" onClick={p.onAnnulla}>
        Annulla
      </button>
    </section>
  );
}

/** Gruppi aperti all'inizio: quelli che quasi tutti hanno. Gli altri si aprono con un tocco. */
const APERTE: Categoria[] = ['banca', 'e-mail', 'telefonia', 'assicurazione', 'pubblica amministrazione'];

/** La strada senza file: si toccano i servizi che si usano e diventano voci. */
function ScegliDaElenco(p: {
  vaultKey: Uint8Array;
  fornitori: Fornitore[];
  giaPresenti: Set<string>;
  onFatto: (aggiunte: number) => Promise<void>;
  onIndietro: () => void;
}) {
  const gruppi = useMemo(
    () => serviziDaScegliere(p.fornitori.map((f) => ({ slug: f.slug, nome: f.nome, categoria: f.categoria, domini: f.domini }))),
    [p.fornitori],
  );
  const [scelti, setScelti] = useState<Set<string>>(new Set());
  const [avanzamento, setAvanzamento] = useState<{ fatte: number; totale: number } | null>(null);
  const [errore, setErrore] = useState<string | null>(null);
  const tutti = gruppi.flatMap((g) => g.servizi);
  const presente = (s: ServizioDaScegliere) => p.giaPresenti.has(s.chiave) || p.giaPresenti.has(s.dominio);
  const daAggiungere = tutti.filter((s) => scelti.has(s.chiave) && !presente(s));

  async function aggiungi() {
    setErrore(null);
    setAvanzamento({ fatte: 0, totale: daAggiungere.length });
    try {
      let fatte = 0;
      for (const s of daAggiungere) {
        await aggiungiVoce(p.vaultKey, {
          tipo: 'account',
          emergenza: false,
          titolo: s.nome,
          note: '',
          fornitore: s.fornitore,
          extra: { categoria: s.categoria, dominio: s.dominio },
        });
        fatte++;
        setAvanzamento({ fatte, totale: daAggiungere.length });
      }
      await p.onFatto(fatte);
    } catch (err) {
      setErrore(err instanceof Error ? err.message : 'Salvataggio non riuscito');
      setAvanzamento(null);
    }
  }

  return (
    <section className="passo larga">
      <button className="link indietro" onClick={p.onIndietro}>
        ‹ Indietro
      </button>
      <h1>Quali servizi usi?</h1>
      <p>Tocca quelli che usi. Diventano voci della tua cassaforte: dopo potrai aggiungere le note per chi resta. Non ti chiediamo nessuna password.</p>
      {gruppi.map((g) => (
        <details key={g.categoria} className="gruppo-servizi" open={APERTE.includes(g.categoria)}>
          <summary>{g.nome}</summary>
          <div className="servizi">
            {g.servizi.map((s) => (
              <label key={s.chiave} className={`spunta servizio ${presente(s) ? 'gia' : ''}`}>
                <input
                  type="checkbox"
                  disabled={presente(s)}
                  checked={presente(s) || scelti.has(s.chiave)}
                  onChange={(e) => {
                    const n = new Set(scelti);
                    if (e.target.checked) n.add(s.chiave);
                    else n.delete(s.chiave);
                    setScelti(n);
                  }}
                />
                <span>
                  {s.nome}
                  {presente(s) && <span className="tenue"> – già nella cassaforte</span>}
                </span>
              </label>
            ))}
          </div>
        </details>
      ))}
      <p className="tenue">Non trovi un servizio? Dopo lo aggiungi con «Aggiungi una voce».</p>
      {errore && <p className="avviso">{errore}</p>}
      <div className="barra-azione">
        <button className="primario" disabled={daAggiungere.length === 0 || !!avanzamento} onClick={aggiungi}>
          {avanzamento
            ? `Cifro e salvo… ${avanzamento.fatte} di ${avanzamento.totale}`
            : daAggiungere.length === 0
              ? 'Tocca i servizi che usi'
              : daAggiungere.length === 1
                ? 'Aggiungi 1 voce'
                : `Aggiungi ${daAggiungere.length} voci`}
        </button>
      </div>
    </section>
  );
}
