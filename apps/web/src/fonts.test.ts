import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const read = (rel: string) => readFileSync(path.resolve(__dirname, rel), 'utf8');

describe('self-hosted fonts', () => {
  it('index.html and the source stylesheets make no request to Google Fonts', () => {
    const html = read('../index.html');
    const css = read('./index.css') + read('./fonts.css') + read('./fonts-mono.css');
    expect(html).not.toMatch(/<link[^>]+(googleapis|gstatic)/);
    expect(css).not.toMatch(/googleapis|gstatic|@import\s+url\(['"]?https?:/);
  });

  it('every @font-face source file exists and ships with its OFL licence', () => {
    for (const file of ['fonts.css', 'fonts-mono.css']) {
      for (const m of read(file).matchAll(/url\('\.\/([^']+)'\)/g)) {
        expect(existsSync(path.resolve(__dirname, m[1])), m[1]).toBe(true);
      }
    }
    for (const lic of ['OFL-Inter.txt', 'OFL-Orbitron.txt', 'OFL-Noto-Sans-Arabic.txt']) {
      expect(existsSync(path.resolve(__dirname, 'assets/fonts', lic)), lic).toBe(true);
    }
    expect(existsSync(path.resolve(__dirname, 'assets/fonts/OFL-IBM-Plex-Mono.txt'))).toBe(true);
  });

  it('keeps the family names the tailwind tokens expect, and Plex Mono out of the main stylesheet', () => {
    expect(read('./fonts.css')).toContain("font-family: 'Inter'");
    expect(read('./fonts.css')).toContain("font-family: 'Orbitron'");
    expect(read('./fonts.css')).toContain("font-family: 'Noto Sans Arabic'");
    expect(read('./fonts.css')).not.toContain('IBM Plex Mono');
    expect(read('./fonts-mono.css')).toContain("font-family: 'IBM Plex Mono'");
    expect(read('./main.tsx')).not.toContain('fonts-mono');
  });
});
