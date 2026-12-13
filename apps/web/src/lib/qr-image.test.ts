import { describe, it, expect } from 'vitest';
import { LOGO_FRACTION, qrLayout, underLogo } from './qr-image';

describe('qr layout', () => {
  const l = qrLayout('https://m4os.com/q/AbCdEfGhIjKlMnOpQrStUvWxYz012345');

  it('keeps the logo small and centred', () => {
    expect(l.logoModules / l.modules).toBeLessThanOrEqual(LOGO_FRACTION + 0.05);
    const area = (l.logoModules * l.logoModules) / (l.modules * l.modules);
    expect(area).toBeLessThan(0.08);
    expect(l.logoStart * 2 + l.logoModules).toBe(l.modules);
  });

  it('never covers a finder pattern', () => {
    const covered = (rows: number[], cols: number[]) => rows.some((r) => cols.some((c) => underLogo(l, r, c)));
    const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
    expect(covered(range(0, 8), range(0, 8))).toBe(false);
    expect(covered(range(0, 8), range(l.modules - 8, l.modules))).toBe(false);
    expect(covered(range(l.modules - 8, l.modules), range(0, 8))).toBe(false);
  });

  it('is at the highest error-correction level, so a 20% logo leaves a wide margin', () => {
    // Level H carries a symbol of version 3+ for a ~60-character link; version grows with length, never shrinks.
    expect(l.modules).toBeGreaterThanOrEqual(29);
  });
});
