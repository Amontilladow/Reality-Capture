import * as brand from './brand';

describe('PDF/XLS brand', () => {
  it('keeps the ARGB constants in step with the hex colours', () => {
    const argb = (hex: string) => `FF${hex.slice(1).toUpperCase()}`;
    expect(brand.INK_ARGB).toBe(argb(brand.INK));
    expect(brand.MUTED_ARGB).toBe(argb(brand.INK_MUTED));
    expect(brand.BORDER_ARGB).toBe(argb(brand.BORDER));
    expect(brand.SECTION_FILL_ARGB).toBe(argb(brand.SECTION_FILL));
    expect(brand.SIGNAL_ARGB).toBe(argb(brand.SIGNAL));
    expect(brand.BLUEPRINT_ARGB).toBe(argb(brand.BLUEPRINT));
  });

  it('uses valid hex colours and a six-colour chart palette that starts with the signal red', () => {
    for (const c of [brand.INK, brand.INK_MUTED, brand.BORDER, brand.SECTION_FILL, brand.SIGNAL, brand.BLUEPRINT, brand.AI_FILL, brand.OK, brand.WARN, brand.DANGER, brand.HIGH]) {
      expect(c).toMatch(/^#[0-9A-F]{6}$/);
    }
    expect(brand.CHART_PALETTE).toHaveLength(6);
    expect(brand.CHART_PALETTE[0]).toBe(brand.SIGNAL);
    expect(new Set(brand.CHART_PALETTE).size).toBe(6);
    expect(brand.XLS_FONT).toBe('Outfit');
  });

  it('registers the three Outfit weights and a no-hyphenation callback only once', () => {
    const Font = { register: jest.fn(), registerHyphenationCallback: jest.fn() };
    brand.registerBrandFonts(Font as unknown as Parameters<typeof brand.registerBrandFonts>[0]);
    brand.registerBrandFonts(Font as unknown as Parameters<typeof brand.registerBrandFonts>[0]);
    expect(Font.register).toHaveBeenCalledTimes(1);
    const arg = Font.register.mock.calls[0][0];
    expect(arg.family).toBe('Outfit');
    expect(arg.fonts.map((f: { fontWeight: number }) => f.fontWeight)).toEqual([400, 600, 700]);
    for (const f of arg.fonts) expect(f.src).toMatch(/outfit-latin-\d00-normal\.woff$/);
    expect(Font.registerHyphenationCallback).toHaveBeenCalledTimes(1);
    const cb = Font.registerHyphenationCallback.mock.calls[0][0];
    expect(cb('construction')).toEqual(['construction']);
  });
});
