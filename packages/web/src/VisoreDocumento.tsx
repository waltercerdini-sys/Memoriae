import { useEffect, useRef, useSyncExternalStore } from 'react';
import { visore } from './stampa';

/**
 * I documenti da stampare (lettere di richiesta, fascicolo) si aprono qui, dentro MEMORIAE, a tutto schermo.
 * Si stampano o si salvano in PDF con la finestra di stampa del dispositivo, e si torna indietro senza perdere l'accesso.
 */
export function VisoreDocumento() {
  const doc = useSyncExternalStore(visore.iscriviti, visore.attuale, visore.attuale);
  const cornice = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (!doc) return;
    const prima = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.scrollTo(0, 0);
    return () => {
      document.body.style.overflow = prima;
    };
  }, [doc]);
  if (!doc) return null;
  return (
    <div className="visore-documento" role="dialog" aria-modal="true" aria-label={doc.titolo}>
      <div className="anteprima-barra">
        <button className="link indietro" onClick={() => visore.chiudi()}>
          ‹ Torna a MEMORIAE
        </button>
        <button className="primario" onClick={() => cornice.current?.contentWindow?.print()}>
          Stampa o salva come PDF
        </button>
        <p className="tenue">Nella finestra di stampa puoi scegliere la stampante oppure «Salva come PDF» (su iPhone: tocca Condividi e poi «Salva in File»).</p>
      </div>
      <iframe ref={cornice} className="anteprima-documento" title={doc.titolo} sandbox="allow-same-origin allow-modals" srcDoc={doc.html} />
    </div>
  );
}
