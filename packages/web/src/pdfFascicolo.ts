import type { Fornitore, Persona } from './api';
import { NOME_RUOLO } from './Persone';
import { statoVoce } from './prontezza';
import { documentiDi, type Voce } from './vault';

/**
 * Il fascicolo per il notaio come file PDF, creato sul dispositivo (il contenuto non passa dal server).
 * Stesse informazioni della pagina da stampare: niente password, niente contenuto delle voci.
 */
const VOLONTA: Record<string, string> = {
  cancellare: 'Chiudere e cancellare',
  conservare: 'Conservare come ricordo',
  trasmettere: 'Consegnare ai destinatari',
};
const TIPO: Record<string, string> = {
  account: 'Account',
  documento: 'Documento',
  istruzione: 'Istruzione',
  dispositivo: 'Dispositivo',
  crypto: 'Criptovalute',
  cartella: 'Cartella',
};
const giorno = (s: string | Date) => new Date(s).toLocaleDateString('it-CH', { day: 'numeric', month: 'long', year: 'numeric' });
const breve = (d: Date) => d.toLocaleDateString('it-CH', { day: '2-digit', month: '2-digit', year: 'numeric' });

export interface DatiFascicolo {
  proprietario: string;
  voci: Voce[];
  persone: Persona[];
  fornitori: Fornitore[];
  conNote: boolean;
}

export function nomeFileFascicolo(oggi = new Date()): string {
  return `MEMORIAE - Fascicolo per il notaio - ${breve(oggi)}.pdf`;
}

export async function creaPdfFascicolo(d: DatiFascicolo): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const modTabelle = (await import('jspdf-autotable')) as Record<string, unknown>;
  // A seconda di come il pacchetto viene caricato, la funzione sta in posti diversi.
  const interno = (modTabelle.default ?? {}) as Record<string, unknown>;
  const candidato = [modTabelle.autoTable, modTabelle.default, interno.autoTable, interno.default].find((f) => typeof f === 'function');
  if (!candidato) throw new Error('componente delle tabelle non disponibile');
  const autoTable = candidato as typeof import('jspdf-autotable').default;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const VERDE: [number, number, number] = [35, 54, 47];
  const TENUE: [number, number, number] = [79, 95, 88];
  const margine = 18;
  const larghezza = 210 - 2 * margine;
  let y = 22;

  const nuovaPagina = (spazio: number) => {
    if (y + spazio > 280) {
      doc.addPage();
      y = 20;
    }
  };
  const testo = (t: string, o: { size?: number; bold?: boolean; colore?: [number, number, number]; dopo?: number } = {}) => {
    doc.setFont('helvetica', o.bold ? 'bold' : 'normal');
    doc.setFontSize(o.size ?? 10.5);
    doc.setTextColor(...(o.colore ?? VERDE));
    const righe = doc.splitTextToSize(t, larghezza) as string[];
    const alto = righe.length * (o.size ?? 10.5) * 0.42;
    nuovaPagina(alto);
    doc.text(righe, margine, y);
    y += alto + (o.dopo ?? 2.5);
  };
  const titolo2 = (t: string) => {
    y += 3;
    testo(t, { size: 14, bold: true, dopo: 3 });
  };
  const tabella = (head: string[], body: string[][]) => {
    autoTable(doc, {
      startY: y,
      head: [head],
      body,
      margin: { left: margine, right: margine },
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 2, textColor: VERDE, lineColor: [210, 220, 214], lineWidth: 0.2 },
      headStyles: { fillColor: [233, 238, 232], textColor: VERDE, fontStyle: 'bold' },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;
  };

  const nomi = (ids: string[]) => ids.map((id) => d.persone.find((p) => p.id === id)?.nome).filter(Boolean).join(', ') || '—';
  const account = d.voci.filter((v) => v.tipo === 'account');
  const altre = d.voci.filter((v) => v.tipo !== 'account' && v.tipo !== 'lettera' && v.tipo !== 'ricordo');
  const ricordi = d.voci.filter((v) => v.tipo === 'ricordo');
  const lettere = d.voci.filter((v) => v.tipo === 'lettera');
  const abbonamenti = Math.round(d.voci.reduce((s, v) => s + (v.contenuto.abbonamento?.chfMese ?? 0), 0) * 12);
  const fornitore = (v: Voce) => d.fornitori.find((f) => f.slug === v.contenuto.fornitore);
  const nota = (v: Voce) => (d.conNote && v.contenuto.note ? `\n${v.contenuto.note}` : '');
  const eredita = (v: Voce) => {
    const f = fornitore(v);
    if (!f || f.daVivi.length === 0) return '—';
    const contatti = v.contenuto.erede?.contatti ?? [];
    if (contatti.length) return `Impostata: ${contatti.join(', ')}`;
    return v.contenuto.impostatoDaVivo ? 'Impostata' : 'Non ancora impostata';
  };
  const incomplete = d.voci.filter((v) => v.tipo !== 'ricordo' && !statoVoce(v, d.fornitori).completa).length;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(47, 107, 87);
  doc.text('M E M O R I A E', margine, 14);
  testo(`Eredità digitale di ${d.proprietario}`, { size: 20, bold: true, dopo: 2 });
  testo(`Fascicolo per il notaio, preparato con MEMORIAE il ${giorno(new Date())}.`, { colore: TENUE, dopo: 5 });

  testo('Documento riservato: conservalo con il testamento e non lasciarlo in giro sul computer.', { bold: true, dopo: 4 });
  testo(
    `Cos'è questo fascicolo. L'elenco dei profili digitali, dei documenti e delle volontà registrati da ${d.proprietario} in MEMORIAE. Non contiene password né il contenuto delle voci, che restano cifrati.`,
  );
  testo(
    'Cosa non è. Non è un testamento e non lo sostituisce: per disposizioni giuridicamente vincolanti valgono le forme previste dalla legge (testamento olografo, interamente scritto a mano, datato e firmato, o testamento pubblico).',
  );
  testo(
    "Come si apre la cassaforte. In caso di decesso una persona di fiducia chiede l'apertura; un operatore MEMORIAE verifica la richiesta con i documenti; dopo 14 giorni d'attesa ognuno riceve solo ciò che gli è stato assegnato.",
  );

  titolo2('Persone indicate');
  tabella(
    ['Nome', 'Ruolo', 'E-mail', 'Invito'],
    d.persone.map((p) => [p.nome, p.soloLettere ? 'Riceve solo lettere' : NOME_RUOLO[p.ruolo], p.email ?? '—', p.statoInvito === 'accettato' ? 'Ha accettato' : 'Non ancora']),
  );

  if (account.length) {
    titolo2(`Account e servizi (${account.length})`);
    tabella(
      ['Account', 'Volontà', 'A chi va', "Funzione d'eredità del servizio"],
      account.map((v) => [
        `${v.contenuto.titolo}${fornitore(v) ? `\n${fornitore(v)!.nome}` : ''}${v.contenuto.abbonamento ? `\nAbbonamento: CHF ${v.contenuto.abbonamento.chfMese.toFixed(2)} al mese` : ''}${nota(v)}`,
        v.contenuto.azione ? VOLONTA[v.contenuto.azione]! : 'Non indicata',
        nomi(v.contenuto.destinatari ?? []),
        eredita(v),
      ]),
    );
  }
  if (abbonamenti > 0) testo(`Abbonamenti in elenco: circa CHF ${abbonamenti.toLocaleString('de-CH')} all'anno, da disdire.`, { bold: true, dopo: 4 });

  if (altre.length) {
    titolo2(`Documenti, istruzioni e altri beni (${altre.length})`);
    tabella(
      ['Voce', 'Tipo', 'A chi va', 'Allegati'],
      altre.map((v) => [
        `${v.contenuto.titolo}${v.emergenza ? '\nServe anche in caso di emergenza' : ''}${nota(v)}`,
        TIPO[v.tipo] ?? v.tipo,
        nomi(v.contenuto.destinatari ?? []),
        String(documentiDi(v.id, v.contenuto).length || '—'),
      ]),
    );
  }

  if (lettere.length) {
    titolo2(`Lettere per il futuro (${lettere.length})`);
    testo('Il testo delle lettere resta chiuso e cifrato: qui solo a chi vanno e quando si aprono.', { colore: TENUE });
    tabella(
      ['Per', 'Si apre'],
      lettere.map((v) => [nomi(v.remota.lettera?.destinatari ?? []), v.remota.lettera?.consegnaIl ? giorno(v.remota.lettera.consegnaIl) : "Con l'apertura della cassaforte"]),
    );
  }

  if (ricordi.length) {
    titolo2('Libro dei ricordi');
    testo(
      `${ricordi.length} ${ricordi.length === 1 ? 'risposta registrata' : 'risposte registrate'}, per ${nomi(ricordi[0]!.contenuto.destinatari ?? [])}. Il contenuto resta cifrato.`,
    );
  }

  titolo2('Proposta di clausola per il testamento');
  testo(
    "«Per i miei account, i miei dati e i miei beni digitali valgono le volontà che ho registrato nel servizio MEMORIAE e che risulteranno alla data della mia morte. Chiedo ai miei eredi e all'esecutore testamentario di rispettarle e di collaborare con le persone di fiducia che vi ho indicato.»",
  );
  testo('Testo indicativo, da far valutare al notaio prima di inserirlo nel testamento.', { colore: TENUE, dopo: 4 });
  if (incomplete) testo(`Al momento della stampa ${incomplete === 1 ? '1 voce era' : `${incomplete} voci erano`} ancora da completare in MEMORIAE.`, { colore: TENUE });
  testo('Le volontà possono cambiare dopo questa stampa: fa fede quanto registrato in MEMORIAE.', { colore: TENUE });

  const pagine = doc.getNumberOfPages();
  for (let i = 1; i <= pagine; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...TENUE);
    doc.text(`${d.proprietario} – fascicolo MEMORIAE – pagina ${i} di ${pagine}`, margine, 290);
  }
  return doc.output('blob');
}
