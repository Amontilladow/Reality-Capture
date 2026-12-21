import { describe, expect, it, vi } from 'vitest';
import { normalizePath } from './web-vitals';

describe('normalizePath', () => {
  it('collapses UUIDs and share tokens, keeps named routes', () => {
    expect(normalizePath('/projects/3f2b1c9e-0a4d-4f2e-9b1a-1234567890ab/rfis/main')).toBe('/projects/:id/rfis/main');
    expect(normalizePath('/progress-report/AbCdEfGhIjKlMnOp1234')).toBe('/progress-report/:id');
    expect(normalizePath('/login?next=/x')).toBe('/login');
  });
});

describe('startWebVitals metric selection', () => {
  it('registers load metrics by default and only CLS/INP when started late', async () => {
    vi.resetModules();
    const calls: string[] = [];
    vi.doMock('web-vitals', () => ({
      onCLS: () => calls.push('CLS'), onINP: () => calls.push('INP'), onFCP: () => calls.push('FCP'),
      onLCP: () => calls.push('LCP'), onTTFB: () => calls.push('TTFB'),
    }));
    const { startWebVitals } = await import('./web-vitals');
    startWebVitals('/x');
    expect(calls.sort()).toEqual(['CLS', 'FCP', 'INP', 'LCP', 'TTFB']);
    calls.length = 0;
    startWebVitals('/x', { loadMetrics: false });
    expect(calls.sort()).toEqual(['CLS', 'INP']);
    vi.doUnmock('web-vitals');
  });
});
