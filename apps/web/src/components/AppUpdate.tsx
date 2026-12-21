import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import {
  applyUpdate,
  isUpdateAvailable,
  onRouteChange,
  startUpdateWatcher,
  subscribeToUpdates,
} from '../lib/app-update';

// Mounted once inside the router (main.tsx). Watches for a new release
// (lib/app-update.ts), switches to it on the next page change, and offers an
// Update button while the person stays on one page.
export function AppUpdate() {
  const location = useLocation();
  const first = useRef(true);
  const available = useSyncExternalStore(subscribeToUpdates, isUpdateAvailable, () => false);

  useEffect(() => {
    startUpdateWatcher();
  }, []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    onRouteChange();
  }, [location.pathname]);

  if (!available) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] max-w-md panel border border-blueprint/40 px-4 py-2 shadow-lg flex items-center gap-4 text-sm text-ink-100"
    >
      <span className="flex-1">A new version of M4OS is ready.</span>
      <button type="button" className="btn-secondary shrink-0" onClick={() => applyUpdate() || window.location.reload()}>
        Update
      </button>
    </div>
  );
}
