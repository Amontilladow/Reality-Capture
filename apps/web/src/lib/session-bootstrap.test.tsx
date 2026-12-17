import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';

vi.mock('./api/client', () => ({
  bootstrapSession: vi.fn(async () => {
    const { useAuthStore } = await import('../store/auth.store');
    useAuthStore.getState().setHydrated();
  }),
}));

import { bootstrapSession } from './api/client';
import { MARKETING_PAGES, publishedPages } from '../marketing/page-registry';
import { USER_KEY, useAuthStore } from '../store/auth.store';
import { hasSessionHint, isPublicMarketingPath, isTokenLinkPath, shouldBootstrapSession, shouldCollectTelemetry } from './session-bootstrap';
import { useSessionBootstrap } from './hooks/use-session-bootstrap';

const PRIVATE_AND_AUTH_ROUTES = [
  '/login',
  '/signup',
  '/register-company',
  '/forgot-password',
  '/reset-password?token=x',
  '/accept-invitation?token=x',
  '/pending-approval',
  '/projects',
  '/projects/123',
  '/projects/123/issues',
  '/notifications',
  '/this-does-not-exist',
  '/about',
];

beforeEach(() => {
  localStorage.clear();
  vi.mocked(bootstrapSession).mockClear();
  useAuthStore.setState({ accessToken: null, user: null, isHydrated: false });
});

describe('shouldBootstrapSession (pure rule)', () => {
  it('skips the refresh for an anonymous visitor on every published marketing page', () => {
    for (const page of publishedPages()) {
      expect(shouldBootstrapSession(page.path, false), page.path).toBe(false);
      if (page.path !== '/') expect(shouldBootstrapSession(`${page.path}/`, false), `${page.path}/`).toBe(false);
    }
    expect(shouldBootstrapSession('/product?utm_source=x#top', false)).toBe(false);
  });

  it('still refreshes on a marketing page when this browser holds a session', () => {
    for (const page of publishedPages()) {
      expect(shouldBootstrapSession(page.path, true), page.path).toBe(true);
    }
  });

  it('always refreshes on auth, private, draft and unknown routes, with or without a hint', () => {
    for (const route of PRIVATE_AND_AUTH_ROUTES) {
      expect(shouldBootstrapSession(route, false), `${route} anon`).toBe(true);
      expect(shouldBootstrapSession(route, true), `${route} signed-in`).toBe(true);
    }
  });

  it('treats only published pages as public (an unpublished draft is not)', () => {
    const drafts = MARKETING_PAGES.filter((p) => p.draft);
    expect(drafts.length).toBeGreaterThan(0);
    for (const page of drafts) expect(isPublicMarketingPath(page.path)).toBe(false);
  });

  it('never treats a private prefix as a marketing page', () => {
    for (const route of PRIVATE_AND_AUTH_ROUTES) {
      if (route === '/about') continue; // draft, covered above
      expect(isPublicMarketingPath(route), route).toBe(false);
    }
  });
});

const TOKEN_LINKS = ['/rfi/external/abc', '/progress-report/abc', '/documents/external/abc', '/rfi/external/abc/'];

describe('token-link pages', () => {
  it('never refresh, with or without a session hint', () => {
    for (const route of TOKEN_LINKS) {
      expect(isTokenLinkPath(route), route).toBe(true);
      expect(shouldBootstrapSession(route, false), `${route} anon`).toBe(false);
      expect(shouldBootstrapSession(route, true), `${route} signed-in`).toBe(false);
    }
  });

  it('only exact token routes are exempt: bare prefixes, deeper paths and internal routes still refresh', () => {
    for (const route of ['/rfi/external', '/rfi/external/abc/extra', '/rfi', '/rfi/abc', '/documents', '/documents/abc', '/progress-report', '/projects/1/progress-report', '/login']) {
      expect(isTokenLinkPath(route), route).toBe(false);
      expect(shouldBootstrapSession(route, false), route).toBe(true);
    }
  });

  it('keeps web-vitals telemetry on token pages (only anonymous marketing pages are exempt)', () => {
    for (const route of TOKEN_LINKS) expect(shouldCollectTelemetry(route, false), route).toBe(true);
  });
});

describe('shouldCollectTelemetry', () => {
  it('is off only for an anonymous visitor on a published marketing page', () => {
    for (const page of publishedPages()) {
      expect(shouldCollectTelemetry(page.path, false), page.path).toBe(false);
      expect(shouldCollectTelemetry(page.path, true), `${page.path} signed-in`).toBe(true);
    }
    for (const route of [...PRIVATE_AND_AUTH_ROUTES, '/projects/1/issues']) {
      expect(shouldCollectTelemetry(route, false), route).toBe(true);
      expect(shouldCollectTelemetry(route, true), route).toBe(true);
    }
  });
});

describe('session hint', () => {
  it('reads the same record the auth store persists', () => {
    expect(hasSessionHint()).toBe(false);
    localStorage.setItem(USER_KEY, '{"id":"u1"}');
    expect(hasSessionHint()).toBe(true);
  });

  it('is removed by the store sign-out path, so a signed-out browser skips again', () => {
    localStorage.setItem(USER_KEY, '{"id":"u1"}');
    useAuthStore.getState().clear();
    expect(hasSessionHint()).toBe(false);
    expect(shouldBootstrapSession('/', hasSessionHint())).toBe(false);
  });

  it('fails safe (refreshes) when storage is unavailable', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(hasSessionHint()).toBe(true);
    spy.mockRestore();
  });
});

function wrapperFor(initialPath: string) {
  return ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[initialPath]}>{children}</MemoryRouter>;
}

describe('useSessionBootstrap (regression: no /auth/refresh for anonymous public visitors)', () => {
  it('makes no refresh call on / or /product for an anonymous visitor, and marks the store hydrated', () => {
    for (const path of ['/', '/product']) {
      vi.mocked(bootstrapSession).mockClear();
      useAuthStore.setState({ isHydrated: false });
      renderHook(() => useSessionBootstrap(), { wrapper: wrapperFor(path) });
      expect(bootstrapSession, path).not.toHaveBeenCalled();
      expect(useAuthStore.getState().isHydrated, path).toBe(true);
    }
  });

  it('refreshes once on / when the browser holds a session (signed-in users still go into the app)', () => {
    localStorage.setItem(USER_KEY, '{"id":"u1"}');
    renderHook(() => useSessionBootstrap(), { wrapper: wrapperFor('/') });
    expect(bootstrapSession).toHaveBeenCalledTimes(1);
  });

  it.each(['/login', '/projects', '/projects/1/issues', '/pending-approval'])(
    'refreshes exactly once on %s for an anonymous browser (private-route auth unchanged)',
    (path) => {
      renderHook(() => useSessionBootstrap(), { wrapper: wrapperFor(path) });
      expect(bootstrapSession).toHaveBeenCalledTimes(1);
      expect(useAuthStore.getState().isHydrated).toBe(false);
    },
  );

  it('keeps ProtectedRoute waiting: store stays un-hydrated until the refresh resolves', async () => {
    renderHook(() => useSessionBootstrap(), { wrapper: wrapperFor('/projects') });
    expect(useAuthStore.getState().isHydrated).toBe(false);
    await act(async () => {
      await Promise.resolve();
    });
    expect(useAuthStore.getState().isHydrated).toBe(true);
  });

  it('runs the refresh when an anonymous visitor leaves the marketing page for Sign in, and only once', async () => {
    const { result } = renderHook(
      () => {
        useSessionBootstrap();
        return useNavigate();
      },
      { wrapper: wrapperFor('/') },
    );
    expect(bootstrapSession).not.toHaveBeenCalled();
    expect(useAuthStore.getState().isHydrated).toBe(true);

    await act(async () => {
      result.current('/login');
    });
    expect(bootstrapSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      result.current('/projects');
    });
    expect(bootstrapSession).toHaveBeenCalledTimes(1);
  });

  it('does not refresh while moving between marketing pages anonymously', async () => {
    const { result } = renderHook(
      () => {
        useSessionBootstrap();
        return useNavigate();
      },
      { wrapper: wrapperFor('/') },
    );
    await act(async () => {
      result.current('/product');
    });
    await act(async () => {
      result.current('/');
    });
    expect(bootstrapSession).not.toHaveBeenCalled();
  });
});
