import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Hydration-boundary scenarios for the theme toggle, using the REAL inline
// scripts from index.html and the REAL theme store:
//   1. pre-hydration  : prerendered toggle clicked before the bundle exists
//   2. mid-hydration  : bundle loaded (store exists) but #prerender still shown
//   3. post-hydration : #prerender removed, React's toggle takes over
//   4. first paint    : the <head> bootstrap sets the theme before any stylesheet
const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const bootstrap = inlineScripts.find((s) => s.includes("getItem('rc-theme')"))!;
const toggleScript = inlineScripts.find((s) => s.includes('#prerender button[aria-label^="Switch to"]'))!;

const added: [string, EventListenerOrEventListenerObject][] = [];
const realAdd = document.addEventListener.bind(document);

function mountPrerender() {
  document.body.innerHTML = `<div id="prerender"><button type="button" aria-label="Switch to light mode"><svg></svg><svg></svg></button></div><div id="root"></div>`;
  return document.querySelector('#prerender button') as HTMLButtonElement;
}
const run = (src: string) => new Function(src)(); // eslint-disable-line no-new-func
const theme = () => document.documentElement.getAttribute('data-theme');

beforeEach(() => {
  vi.resetModules();
  document.addEventListener = ((t: string, l: EventListenerOrEventListenerObject, o?: unknown) => { added.push([t, l]); realAdd(t, l, o as never); }) as never;
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});
afterEach(() => {
  for (const [t, l] of added.splice(0)) document.removeEventListener(t, l);
  document.addEventListener = realAdd as never;
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('first paint (no flash of the wrong theme)', () => {
  it('the theme bootstrap is the first script in <head>, before any stylesheet or module script', () => {
    const boot = html.indexOf("getItem('rc-theme')");
    const firstLink = html.search(/<link[^>]+rel="stylesheet"/);
    const firstModule = html.indexOf('type="module"');
    expect(boot).toBeGreaterThan(-1);
    if (firstLink > -1) expect(boot).toBeLessThan(firstLink);
    if (firstModule > -1) expect(boot).toBeLessThan(firstModule);
    expect(html.indexOf('<body')).toBeGreaterThan(boot);
  });
  it('applies the stored theme synchronously: light stays light, anything else is dark', () => {
    localStorage.setItem('rc-theme', 'light'); run(bootstrap); expect(theme()).toBe('light');
    localStorage.setItem('rc-theme', 'garbage'); run(bootstrap); expect(theme()).toBe('dark');
    localStorage.clear(); run(bootstrap); expect(theme()).toBe('dark');
  });
  it('registers the click handler exactly once in the document', () => {
    expect(inlineScripts.filter((s) => s.includes('#prerender button[aria-label^="Switch to"]'))).toHaveLength(1);
  });
});

describe('pre-hydration (React not loaded at all)', () => {
  it('toggles Dark -> Light -> Dark with each click flipping exactly once', () => {
    run(bootstrap); run(toggleScript); const btn = mountPrerender();
    btn.click(); expect(theme()).toBe('light');
    btn.click(); expect(theme()).toBe('dark');
  });
  it('survives a "refresh": the choice is read back by the bootstrap and the toggle label matches', () => {
    run(bootstrap); run(toggleScript); let btn = mountPrerender();
    btn.click(); expect(localStorage.getItem('rc-theme')).toBe('light');
    // simulate reload: fresh document state, same storage
    document.documentElement.removeAttribute('data-theme');
    run(bootstrap); btn = mountPrerender();
    expect(theme()).toBe('light');
    document.dispatchEvent(new Event('DOMContentLoaded'));
    expect(btn.getAttribute('aria-label')).toBe('Switch to dark mode');
  });
  it('still switches the page when localStorage is unavailable (just not persisted)', () => {
    run(bootstrap);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    run(toggleScript); const btn = mountPrerender();
    expect(() => btn.click()).not.toThrow();
    expect(theme()).toBe('light');
  });
  it('a click on a child icon inside the button counts (event delegation)', () => {
    run(bootstrap); run(toggleScript); const btn = mountPrerender();
    btn.querySelector('svg')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(theme()).toBe('light');
  });
});

describe('mid-hydration (bundle loaded, #prerender still on screen)', () => {
  it('the already-loaded React store follows the prerendered toggle, so React\'s own toggle is not stale', async () => {
    run(bootstrap); run(toggleScript); const btn = mountPrerender();
    const { useThemeStore } = await import('./store/theme.store');
    expect(useThemeStore.getState().theme).toBe('dark');
    btn.click();                                              // user clicks the static toggle
    expect(theme()).toBe('light');
    expect(useThemeStore.getState().theme).toBe('light');     // store followed (no conflicting state)
    useThemeStore.getState().toggleTheme();                    // React's toggle, first click after takeover
    expect(theme()).toBe('dark');                              // responds on the FIRST click
    expect(localStorage.getItem('rc-theme')).toBe('dark');
  });
  it('toggleTheme trusts the page even if the store missed the event', async () => {
    run(bootstrap); const { useThemeStore } = await import('./store/theme.store');
    document.documentElement.setAttribute('data-theme', 'light'); // changed behind the store's back
    useThemeStore.getState().toggleTheme();
    expect(theme()).toBe('dark');
  });
  it('loading the bundle after a click with storage unavailable keeps the clicked theme instead of reverting it', async () => {
    run(bootstrap);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    run(toggleScript); const btn = mountPrerender();
    btn.click(); expect(theme()).toBe('light');
    const { useThemeStore } = await import('./store/theme.store'); // bundle finishes loading now
    expect(useThemeStore.getState().theme).toBe('light');
    expect(theme()).toBe('light');
  });
});

describe('post-hydration (React owns the toggle)', () => {
  it('once #prerender is removed the inline handler ignores every click: no double handling', async () => {
    run(bootstrap); run(toggleScript); mountPrerender();
    const { useThemeStore } = await import('./store/theme.store');
    document.getElementById('prerender')!.remove();
    document.body.insertAdjacentHTML('beforeend', '<button id="react-toggle" aria-label="Switch to light mode"></button>');
    const react = document.getElementById('react-toggle')!;
    react.addEventListener('click', () => useThemeStore.getState().toggleTheme());
    react.click();
    expect(theme()).toBe('light');                              // flipped once, by React only
    react.click();
    expect(theme()).toBe('dark');
    expect(localStorage.getItem('rc-theme')).toBe('dark');
  });
  it('the real store and DOM never disagree after any sequence of toggles from either source', async () => {
    run(bootstrap); run(toggleScript); const btn = mountPrerender();
    const { useThemeStore } = await import('./store/theme.store');
    btn.click(); useThemeStore.getState().toggleTheme(); btn.click(); useThemeStore.getState().toggleTheme(); btn.click();
    expect(useThemeStore.getState().theme).toBe(theme());
    expect(localStorage.getItem('rc-theme')).toBe(theme());
  });
});
