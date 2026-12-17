import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { bootstrapSession } from '../api/client';
import { shouldBootstrapSession } from '../session-bootstrap';
import { useAuthStore } from '../../store/auth.store';

// Runs the silent session refresh at most once per page load, and only when
// the current route needs it (see session-bootstrap.ts). An anonymous visitor
// on a public marketing page is marked hydrated immediately, with no network
// request. If they then navigate in-app to any other route (Sign in, a private
// route), the refresh runs at that moment, and the store is un-hydrated first
// so ProtectedRoute waits for it exactly as it does on a fresh load.
export function useSessionBootstrap(): void {
  const { pathname } = useLocation();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    if (!shouldBootstrapSession(pathname)) {
      if (!useAuthStore.getState().isHydrated) useAuthStore.getState().setHydrated();
      return;
    }
    started.current = true;
    useAuthStore.setState({ isHydrated: false });
    void bootstrapSession();
  }, [pathname]);
}
