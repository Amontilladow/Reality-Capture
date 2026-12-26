import { useEffect, useState, type ReactNode } from 'react';
import { Modal } from '../ui/Modal';
import { checkInstalled, ensureAppWorker, promptInstall, useInstallMode, type InstallMode } from '../../lib/pwa-install';

// "Install M4OS app", beside the project doors on the Projects home (Moe, 26 Dec 2026), so every signed-in person
// sees it. Where the browser has its own install window (Chrome, Edge, Android) a tap opens it; on Safari and Firefox
// for Android it shows the few taps that browser needs. Hidden once M4OS is installed or opened as the app, and on
// browsers that can't install web apps at all. Logic: lib/pwa-install.ts.

function DownloadGlyph({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4v11M7 10l5 5 5-5" />
      <path d="M5 19h14" />
    </svg>
  );
}

function ShareGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="inline w-4 h-4 align-text-bottom text-blueprint" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Share">
      <path d="M12 3v12M8 7l4-4 4 4" />
      <path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
    </svg>
  );
}

const STEPS: Record<Exclude<InstallMode, 'prompt' | 'none'>, { title: string; steps: ReactNode[] }> = {
  ios: {
    title: 'Add M4OS to your Home Screen',
    steps: [
      <>Tap <ShareGlyph /> <b>Share</b> in the browser bar (at the bottom in Safari, beside the address in Chrome).</>,
      <>Scroll down and tap <b>Add to Home Screen</b>.</>,
      <>Tap <b>Add</b>. M4OS now opens from its own icon, full screen, and can send you notifications.</>,
    ],
  },
  'mac-safari': {
    title: 'Add M4OS to your Dock',
    steps: [
      <>In the Safari menu bar, open <b>File</b>.</>,
      <>Choose <b>Add to Dock…</b></>,
      <>Click <b>Add</b>. M4OS opens from the Dock in its own window.</>,
    ],
  },
  'android-manual': {
    title: 'Install M4OS on this phone',
    steps: [
      <>Tap the browser menu <b>⋮</b> (top right in Chrome and Edge, bottom bar <b>≡</b> in Samsung Internet).</>,
      <>Tap <b>Install app</b> or <b>Add to Home screen</b> (Samsung Internet: <b>Add page to</b> › <b>Home screen</b>).</>,
      <>Tap <b>Install</b>. M4OS now opens from its own icon, full screen.</>,
    ],
  },
  'desktop-manual': {
    title: 'Install M4OS on this computer',
    steps: [
      <>Click the <b>install icon</b> at the right end of the address bar, if you see one.</>,
      <>Or open the browser menu <b>⋮</b> / <b>…</b>: in Chrome <b>Cast, save and share</b> › <b>Install page as app</b>; in Edge <b>Apps</b> › <b>Install this site as an app</b>.</>,
      <>Click <b>Install</b>. M4OS opens in its own window and gets a Start menu and taskbar icon.</>,
    ],
  },
};

export function InstallAppButton({ className = '' }: { className?: string }) {
  const mode = useInstallMode();
  const [helpOpen, setHelpOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { ensureAppWorker(); void checkInstalled(); }, []);
  if (mode === 'none') return null;

  async function onClick() {
    if (mode === 'prompt') {
      setBusy(true);
      try { await promptInstall(); } finally { setBusy(false); }
      return;
    }
    setHelpOpen(true);
  }

  const help = mode !== 'prompt' ? STEPS[mode] : null;

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        className={`install-app-btn ${className}`}
        data-testid="install-app-button"
        aria-label="Install the M4OS app on this device"
      >
        <DownloadGlyph />
        <span className="sm:hidden">Install app</span>
        <span className="hidden sm:inline">Install M4OS app</span>
      </button>
      {help && (
        <Modal open={helpOpen} onClose={() => setHelpOpen(false)} title={help.title} eyebrow="Install">
          <ol className="space-y-4 text-sm text-ink-300">
            {help.steps.map((s, i) => (
              <li key={i} className="flex gap-4">
                <span className="shrink-0 grid place-items-center w-6 h-6 rounded-full bg-gold text-base-950 text-xs font-bold">{i + 1}</span>
                <span className="leading-6">{s}</span>
              </li>
            ))}
          </ol>
          <button type="button" onClick={() => setHelpOpen(false)} className="btn-secondary w-full mt-6 justify-center">Got it</button>
        </Modal>
      )}
    </>
  );
}
