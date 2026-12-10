import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The prerendered (pre-React) copy of a public page has a theme toggle with no
// React handlers. index.html carries a small inline script that makes it work
// until React replaces it (or for good if the bundle never loads). This runs
// that real script, extracted from index.html, against a prerender-shaped DOM.
function loadInlineScript(): string {
  const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const s = scripts.find((x) => x.includes('#prerender button[aria-label^="Switch to"]'));
  if (!s) throw new Error('prerender toggle script not found in index.html');
  return s;
}

describe('prerendered theme toggle (works before React loads)', () => {
  let btn: HTMLButtonElement;
  const added: [string, EventListenerOrEventListenerObject][] = [];
  const realAdd = document.addEventListener.bind(document);
  beforeEach(() => {
    document.addEventListener = ((t: string, l: EventListenerOrEventListenerObject, o?: unknown) => { added.push([t, l]); realAdd(t, l, o as never); }) as never;
    localStorage.clear();
    document.documentElement.setAttribute('data-theme', 'dark');
    document.body.innerHTML = `<div id="prerender"><button type="button" aria-label="Switch to light mode">
      <svg class="sun"></svg><svg class="moon"></svg></button></div><div id="outside"><button aria-label="Switch to light mode" id="other"></button></div>`;
    // eslint-disable-next-line no-new-func
    new Function(loadInlineScript())();
    btn = document.querySelector('#prerender button')!;
  });
  afterEach(() => {
    for (const [t, l] of added.splice(0)) document.removeEventListener(t, l);
    document.addEventListener = realAdd as never;
    document.body.innerHTML = ''; localStorage.clear();
  });

  it('Dark -> Light updates data-theme, persists under rc-theme, and flips label and icons', () => {
    btn.click();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('rc-theme')).toBe('light');
    expect(btn.getAttribute('aria-label')).toBe('Switch to dark mode');
    expect(btn.querySelector('.sun, svg')!.getAttribute('class')).toContain('opacity-0');
  });

  it('Light -> Dark, and multiple consecutive toggles stay consistent', () => {
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) { btn.click(); seen.push(document.documentElement.getAttribute('data-theme')!); }
    expect(seen).toEqual(['light', 'dark', 'light', 'dark', 'light']);
    expect(localStorage.getItem('rc-theme')).toBe('light');
  });

  it('only reacts inside #prerender, so it can never double-handle the real React toggle', () => {
    (document.getElementById('other') as HTMLButtonElement).click();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
