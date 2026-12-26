import openinboxConfig from './openinbox.config';

describe('openinbox config', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  it('is off by default', () => {
    delete process.env.OPENINBOX_ENABLED;
    expect(openinboxConfig()).toEqual({ enabled: false });
  });

  it('only the exact string "true" turns it on', () => {
    for (const [value, enabled] of [['true', true], ['TRUE', false], ['1', false], ['yes', false], ['', false]] as const) {
      process.env.OPENINBOX_ENABLED = value;
      expect(openinboxConfig().enabled).toBe(enabled);
    }
  });
});
