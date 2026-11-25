import { describe, expect, it } from 'vitest';
import { traguardoDaMostrare } from '../src/Piano';

describe('invito gentile ad attivare MEMORIAE', () => {
  const ora = Date.UTC(2026, 11, 10);
  it('solo dopo un traguardo, uno alla volta', () => {
    expect(traguardoDaMostrare({ voci: 3, persone: 0, lettere: 0 }, [], null, ora)).toBeNull();
    expect(traguardoDaMostrare({ voci: 3, persone: 1, lettere: 0 }, [], null, ora)).toBe('persona');
    expect(traguardoDaMostrare({ voci: 6, persone: 1, lettere: 0 }, ['persona'], null, ora)).toBe('voci');
    expect(traguardoDaMostrare({ voci: 6, persone: 1, lettere: 1 }, ['persona', 'voci', 'lettera'], null, ora)).toBeNull();
  });
  it('al massimo uno a settimana', () => {
    const c = { voci: 6, persone: 1, lettere: 1 };
    expect(traguardoDaMostrare(c, ['persona'], ora - 3 * 86_400_000, ora)).toBeNull();
    expect(traguardoDaMostrare(c, ['persona'], ora - 8 * 86_400_000, ora)).toBe('voci');
  });
});
