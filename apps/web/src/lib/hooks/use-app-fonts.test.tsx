import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { fontLoaders, resetAppFontRequest, shouldLoadAppFont, surfaceFor, useAppFonts } from './use-app-fonts';

const wrapperFor = (path: string) => ({ children }: { children: ReactNode }) => (
  <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
);

describe('Inter is loaded only inside the application', () => {
  const loader = vi.fn(async () => ({}));

  beforeEach(() => {
    loader.mockClear();
    fontLoaders.app = loader as unknown as typeof fontLoaders.app;
    resetAppFontRequest();
  });

  it('does not load it on published public marketing pages', async () => {
    for (const path of ['/', '/product', '/product/']) renderHook(() => useAppFonts(), { wrapper: wrapperFor(path) });
    await Promise.resolve();
    expect(loader).not.toHaveBeenCalled();
  });

  it.each(['/login', '/projects', '/projects/1/issues', '/rfi/external/abc', '/pending-approval'])('loads it once on %s', (path) => {
    renderHook(() => useAppFonts(), { wrapper: wrapperFor(path) });
    renderHook(() => useAppFonts(), { wrapper: wrapperFor(path) });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('allows a retry after a failed load', async () => {
    loader.mockRejectedValueOnce(new Error('offline'));
    renderHook(() => useAppFonts(), { wrapper: wrapperFor('/projects') });
    await new Promise((r) => setTimeout(r, 0));
    renderHook(() => useAppFonts(), { wrapper: wrapperFor('/projects') });
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('decision rule mirrors the public-page registry', () => {
    expect(shouldLoadAppFont('/')).toBe(false);
    expect(shouldLoadAppFont('/product')).toBe(false);
    expect(shouldLoadAppFont('/notifications')).toBe(true);
    expect(shouldLoadAppFont('/about')).toBe(true); // unpublished draft is not a public page
  });

  it('marks public and sign-in pages as the site surface, the rest as the app', () => {
    expect(surfaceFor('/')).toBe('site');
    expect(surfaceFor('/product/bim-coordination')).toBe('site');
    expect(surfaceFor('/login')).toBe('site');
    expect(surfaceFor('/signup')).toBe('site');
    expect(surfaceFor('/projects')).toBe('app');
    expect(surfaceFor('/projects/1/site-drawings')).toBe('app');
  });
});
