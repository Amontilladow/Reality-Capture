import { useEffect, useState, type ReactNode } from 'react';
import { Modal } from '../ui/Modal';
import {
  ANDROID_APP, canPromptInstall, checkInstalled, ensureAppWorker, isAndroidDevice, promptInstall, useInstallMode, type InstallMode,
} from '../../lib/pwa-install';

// "Install M4OS app", beside the project doors on the Projects home (Moe, 26 Dec 2026), so every signed-in person
// sees it. Where the browser has its own install window (Chrome, Edge, Android) a tap opens it; on Safari and Firefox
// for Android it shows the few taps that browser needs. Hidden once M4OS is installed or opened as the app, and on
// browsers that can't install web apps at all. Logic: lib/pwa-install.ts.
// On Android phones the button first offers the M4OS Android app (Moe, 26 Dec 2026: "Build the APK"), downloaded from
// m4os.com with no Google Play account, and keeps installing from the browser as the second choice.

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

function StepList({ steps }: { steps: ReactNode[] }) {
  return (
    <ol className="space-y-4 text-sm text-ink-300">
      {steps.map((s, i) => (
        <li key={i} className="flex gap-4">
          <span className="shrink-0 grid place-items-center w-6 h-6 rounded-full bg-gold text-base-950 text-xs font-bold">{i + 1}</span>
          <span className="leading-6">{s}</span>
        </li>
      ))}
    </ol>
  );
}

/** Android: the M4OS app download first, the browser's own install second. */
function AndroidAppPanel({ onDone }: { onDone: () => void }) {
  const [browserSteps, setBrowserSteps] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!ANDROID_APP) return null;

  async function installFromBrowser() {
    if (canPromptInstall()) {
      setBusy(true);
      try { if (await promptInstall()) onDone(); } finally { setBusy(false); }
      return;
    }
    setBrowserSteps(true);
  }

  return (
    <div className="space-y-6" data-testid="android-app-panel">
      <div className="space-y-4">
        <a
          href={ANDROID_APP.url}
          download="M4OS.apk"
          type="application/vnd.android.package-archive"
          className="btn-primary w-full justify-center"
          data-testid="android-apk-download"
        >
          <DownloadGlyph />
          Download the Android app
        </a>
        <p className="text-xs text-ink-400 text-center">Version {ANDROID_APP.version}, about {ANDROID_APP.sizeMb} MB, from m4os.com</p>
        <ul className="space-y-2 text-sm text-ink-300 leading-6">
          <li>If you installed M4OS from this page before 2027, uninstall it first; nothing in your projects is lost.</li>
          <li>When the download ends, open it. If Android asks, tap <b>Settings</b> and turn on <b>Allow from this source</b> for your browser, then tap <b>Install</b>.</li>
          <li>If Play Protect says it doesn't know the app, tap <b>More details</b> › <b>Install anyway</b>. M4OS only opens m4os.com.</li>
        </ul>
      </div>
      <div className="border-t border-ink-100/10 pt-4">
        {browserSteps ? (
          <StepList steps={STEPS['android-manual'].steps} />
        ) : (
          <button type="button" onClick={installFromBrowser} disabled={busy} className="btn-secondary w-full justify-center" data-testid="android-browser-install">
            Or install from the browser instead
          </button>
        )}
      </div>
    </div>
  );
}

export function InstallAppButton({ className = '' }: { className?: string }) {
  const mode = useInstallMode();
  const [helpOpen, setHelpOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { ensureAppWorker(); void checkInstalled(); }, []);
  if (mode === 'none') return null;

  const androidApp = ANDROID_APP !== null && isAndroidDevice();

  async function onClick() {
    if (androidApp) { setHelpOpen(true); return; }
    if (mode === 'prompt') {
      setBusy(true);
      try { await promptInstall(); } finally { setBusy(false); }
      return;
    }
    setHelpOpen(true);
  }

  const help = androidApp
    ? { title: 'Install M4OS on this phone', steps: [] as ReactNode[] }
    : mode !== 'prompt' ? STEPS[mode] : null;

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
          {androidApp ? (
            <AndroidAppPanel onDone={() => setHelpOpen(false)} />
          ) : (
            <>
              <StepList steps={help.steps} />
              <button type="button" onClick={() => setHelpOpen(false)} className="btn-secondary w-full mt-6 justify-center">Got it</button>
            </>
          )}
        </Modal>
      )}
    </>
  );
}
