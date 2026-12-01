// A short, quiet chime when a new notification arrives while M4OS is open.
// Generated with the Web Audio API (no sound file to download). On by
// default; each person can switch it off, remembered on this device only.
// Browsers only allow sound after the person has interacted with the page,
// which is always the case once they are signed in and using it; if a
// browser still refuses, the chime is skipped silently.

const STORAGE_KEY = 'rc.notificationChime';
let audio: AudioContext | null = null;
const played = new Set<string>();

export function isChimeEnabled(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setChimeEnabled(on: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    // Storage blocked: the choice lasts for this page load only.
  }
}

function tone(ctx: AudioContext, frequency: number, start: number, duration: number, volume: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(volume, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

// `id` de-duplicates: the header can render more than one bell (desktop and
// mobile layouts), and each would otherwise chime for the same notification.
export function playNotificationChime(id: string, priority?: string): void {
  if (!isChimeEnabled() || played.has(id)) return;
  played.add(id);
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    if (audio.state === 'suspended') void audio.resume();
    const t = audio.currentTime;
    if (priority === 'critical') {
      // Three rising notes, a little louder, for something urgent.
      tone(audio, 660, t, 0.18, 0.12);
      tone(audio, 880, t + 0.2, 0.18, 0.12);
      tone(audio, 1100, t + 0.4, 0.3, 0.12);
    } else {
      // A soft two-note chime.
      tone(audio, 880, t, 0.15, 0.06);
      tone(audio, 1320, t + 0.12, 0.25, 0.05);
    }
  } catch {
    // No audio available: skip silently.
  }
}
