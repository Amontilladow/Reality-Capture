import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('notification chime', () => {
  let started: number;

  beforeEach(() => {
    vi.resetModules();
    window.localStorage.clear();
    started = 0;
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume() { return Promise.resolve(); }
      createOscillator() {
        return { type: '', frequency: { value: 0 }, connect: (n: unknown) => n, start: () => { started += 1; }, stop: () => undefined };
      }
      createGain() {
        return { gain: { setValueAtTime: () => undefined, linearRampToValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined }, connect: (n: unknown) => n };
      }
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);
  });

  it('plays once per notification, even if two bells hear it', async () => {
    const { playNotificationChime } = await import('./notification-sound');
    playNotificationChime('n1');
    playNotificationChime('n1');
    expect(started).toBe(2); // one two-note chime
  });

  it('uses a distinct three-note chime for critical notifications', async () => {
    const { playNotificationChime } = await import('./notification-sound');
    playNotificationChime('n2', 'critical');
    expect(started).toBe(3);
  });

  it('stays silent once switched off on this device', async () => {
    const { playNotificationChime, setChimeEnabled, isChimeEnabled } = await import('./notification-sound');
    expect(isChimeEnabled()).toBe(true);
    setChimeEnabled(false);
    playNotificationChime('n3');
    expect(started).toBe(0);
  });
});
