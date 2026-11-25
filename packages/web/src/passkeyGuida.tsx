import { dispositivoAttuale, type Fonte } from './TrovaTutto';

/** Che cosa scegliere quando il dispositivo chiede dove salvare la passkey. */
export const SCELTA_PASSKEY: Record<Exclude<Fonte, 'altro'>, { nome: string; testo: string }> = {
  iphone: {
    nome: 'iPhone o iPad',
    testo:
      'scegli «Password» di Apple (Portachiavi iCloud). Controlla prima che il Portachiavi iCloud sia attivo, in Impostazioni › il tuo nome › iCloud: così la chiave passa da sola anche agli altri tuoi dispositivi Apple.',
  },
  mac: {
    nome: 'Mac',
    testo:
      'scegli «Password» di Apple (Portachiavi iCloud). Controlla prima che il Portachiavi iCloud sia attivo: così la chiave passa da sola anche all\'iPhone.',
  },
  android: {
    nome: 'Android',
    testo: 'scegli «Gestore delle password di Google»: la chiave resta nel tuo account Google e la ritrovi anche su un nuovo telefono.',
  },
  windows: {
    nome: 'PC Windows (Chrome, Edge o Firefox)',
    testo:
      'scegli «Windows Hello» (a volte si chiama «Microsoft» o «questo dispositivo») e conferma con il PIN o l\'impronta del PC. La chiave resta su questo computer. Se Chrome ti propone il Gestore delle password di Google, va bene anche quello: la ritrovi anche sul telefono Android.',
  },
};

export function DoveSalvarePasskey() {
  const d = typeof navigator === 'undefined' ? 'altro' : dispositivoAttuale(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  const mio = d === 'altro' ? null : SCELTA_PASSKEY[d];
  const altri = Object.entries(SCELTA_PASSKEY).filter(([k]) => k !== d);
  return (
    <div className="riquadro evidenza dove-passkey">
      <p>
        <strong>Il dispositivo ti chiederà dove salvare la chiave.</strong>
      </p>
      {mio ? (
        <p>
          Su {mio.nome}: {mio.testo}
        </p>
      ) : (
        <p>Scegli il gestore di password che usi di solito: Apple su iPhone e Mac, Google su Android, Windows Hello sul PC.</p>
      )}
      <details>
        <summary>Usi un altro dispositivo?</summary>
        {altri.map(([k, v]) => (
          <p key={k}>
            <strong>{v.nome}:</strong> {v.testo}
          </p>
        ))}
      </details>
    </div>
  );
}
