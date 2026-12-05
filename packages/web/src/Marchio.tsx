/** Il marchio MEMORIAE: la M delle due metà accanto al nome. */
export function Marchio() {
  return (
    <span className="marchio">
      <svg className="marchio-segno" viewBox="0 6 100 100" aria-hidden="true">
        <path d="M10 88 V44 A20 20 0 0 1 50 44 V60" fill="none" stroke="currentColor" strokeWidth={13} strokeLinecap="round" />
        <path d="M50 60 V44 A20 20 0 0 1 90 44 V88" fill="none" stroke="#7cc3a2" strokeWidth={13} strokeLinecap="round" />
      </svg>
      MEMORIAE
    </span>
  );
}
