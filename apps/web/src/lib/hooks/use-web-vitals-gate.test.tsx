import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { USER_KEY } from '../../store/auth.store';
import { useWebVitalsGate, vitals } from './use-web-vitals-gate';

const start = vi.spyOn(vitals, 'start').mockImplementation(() => undefined);
const wrap = (path: string) => ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>;

beforeEach(() => {
  localStorage.clear();
  start.mockClear();
});

describe('useWebVitalsGate (anonymous public pages send no telemetry)', () => {
  it.each(['/', '/product'])('does not start on %s for an anonymous visitor', (path) => {
    renderHook(() => useWebVitalsGate(true), { wrapper: wrap(path) });
    expect(start).not.toHaveBeenCalled();
  });

  it('starts on a marketing page when the browser holds a session', () => {
    localStorage.setItem(USER_KEY, '{"id":"u1"}');
    renderHook(() => useWebVitalsGate(true), { wrapper: wrap('/') });
    expect(start).toHaveBeenCalledTimes(1);
  });

  it.each(['/login', '/projects', '/projects/1/issues', '/rfi/external/abc', '/progress-report/abc', '/documents/external/abc', '/nope'])(
    'starts once, with all metrics, on %s (application and token routes keep monitoring)',
    (path) => {
      renderHook(() => useWebVitalsGate(true), { wrapper: wrap(path) });
      expect(start).toHaveBeenCalledTimes(1);
      expect(start).toHaveBeenCalledWith();
    },
  );

  it('stays off in non-production builds', () => {
    renderHook(() => useWebVitalsGate(false), { wrapper: wrap('/projects') });
    expect(start).not.toHaveBeenCalled();
  });

  it('starts once, CLS/INP only, when an anonymous visitor moves from a marketing page into the app', async () => {
    const { result } = renderHook(() => { useWebVitalsGate(true); return useNavigate(); }, { wrapper: wrap('/') });
    expect(start).not.toHaveBeenCalled();
    await act(async () => { result.current('/product'); });
    expect(start).not.toHaveBeenCalled();
    await act(async () => { result.current('/login'); });
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith(undefined, { loadMetrics: false });
    await act(async () => { result.current('/projects'); });
    expect(start).toHaveBeenCalledTimes(1);
  });
});
