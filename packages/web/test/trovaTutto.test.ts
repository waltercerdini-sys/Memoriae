import { describe, expect, it } from 'vitest';
import { dispositivoAttuale, FONTI } from '../src/TrovaTutto';

describe('Trova tutto: istruzioni per dispositivo', () => {
  it('riconosce il dispositivo', () => {
    expect(dispositivoAttuale('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)')).toBe('iphone');
    expect(dispositivoAttuale('Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe('android');
    expect(dispositivoAttuale('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130')).toBe('windows');
    expect(dispositivoAttuale('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('mac');
    expect(dispositivoAttuale('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('iphone');
    expect(dispositivoAttuale('Mozilla/5.0 (X11; Linux x86_64)')).toBe('altro');
  });

  it('ogni scheda ha istruzioni, e su Windows non si parla di Mac', () => {
    for (const f of FONTI) expect(f.gruppi.length).toBeGreaterThan(0);
    const win = FONTI.find((f) => f.id === 'windows')!;
    expect(JSON.stringify(win)).not.toMatch(/Mac/);
    expect(JSON.stringify(FONTI)).not.toMatch(/chrome:\/\//);
  });
});
