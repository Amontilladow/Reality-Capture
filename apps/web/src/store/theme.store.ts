import { create } from 'zustand';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'rc-theme';
// Matches index.css's .theme-transition rule; see its own comment for why
// this is scoped to a brief window around the switch rather than left on.
const TRANSITION_MS = 200;

// Mirrors the inline bootstrap script in index.html (which runs before any
// JS module loads, so the <html data-theme> attribute is already correct
// before first paint; see that script's own comment on why): this just
// re-derives the same decision so the store's initial state agrees with
// what's already on the page, instead of disagreeing for one render.
function readInitialTheme(): Theme {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // localStorage unavailable (private browsing, disabled): fall through
  }
  // No usable stored value: trust what is already on the page. index.html's
  // bootstrap script set it from the same storage, and the prerendered
  // toggle may have changed it since (with storage unavailable it could not
  // persist). Without this, loading the bundle would silently revert it.
  if (typeof document !== 'undefined') {
    const onPage = document.documentElement.getAttribute('data-theme');
    if (onPage === 'light' || onPage === 'dark') return onPage;
  }
  // Dark is the default look (Jet Black / Smoke Grey / Cherry Red); light
  // is an explicit opt-in from the theme toggle.
  return 'dark';
}

function applyTheme(theme: Theme, { animate = false }: { animate?: boolean } = {}) {
  // No DOM during build-time prerendering (scripts/prerender.mjs); nothing to apply.
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (animate) {
    root.classList.add('theme-transition');
    window.setTimeout(() => root.classList.remove('theme-transition'), TRANSITION_MS);
  }
  root.setAttribute('data-theme', theme);
}

interface ThemeState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: readInitialTheme(),
  setTheme: (theme) => {
    // No animated flash on the very first application (module load, before
    // any component mounted): only an explicit user action should
    // trigger the transition.
    applyTheme(theme, { animate: true });
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Store/DOM still update even if persistence isn't available.
    }
    set({ theme });
  },
  // The page is the source of truth, not the in-memory value: the prerendered
  // toggle (index.html) can change <html data-theme> before this store knows.
  toggleTheme: () => get().setTheme(currentTheme(get().theme) === 'dark' ? 'light' : 'dark'),
}));

function currentTheme(fallback: Theme): Theme {
  if (typeof document === 'undefined') return fallback;
  const onPage = document.documentElement.getAttribute('data-theme');
  return onPage === 'light' || onPage === 'dark' ? onPage : fallback;
}

// The prerendered toggle (index.html inline script) announces its changes so
// a store that has already loaded stays in step: otherwise React's own toggle
// would mount showing the old theme's icon and need two clicks to respond.
if (typeof document !== 'undefined') {
  document.addEventListener('rc-theme-change', (e) => {
    const next = (e as CustomEvent<string>).detail;
    if ((next === 'light' || next === 'dark') && next !== useThemeStore.getState().theme) useThemeStore.setState({ theme: next });
  });
}

// Keep <html data-theme> in sync with the store's initial value in case
// index.html's inline bootstrap script didn't run (a stale cached HTML
// shell, a test harness that renders main.tsx directly): a no-op
// attribute write when it already matches.
applyTheme(useThemeStore.getState().theme);
