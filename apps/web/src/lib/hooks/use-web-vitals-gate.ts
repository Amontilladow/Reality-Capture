import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { shouldCollectTelemetry } from '../session-bootstrap';
import { startWebVitals } from '../web-vitals';

export const vitals = { start: startWebVitals };

// Starts Core Web Vitals reporting at most once per page load, and never for
// an anonymous visitor on a public marketing page (no telemetry request is
// made there). Production builds only. If that visitor later moves into the
// application in the same page load, reporting starts at that moment with
// CLS/INP only; a fresh load of any application route reports everything.
export function useWebVitalsGate(enabled: boolean = import.meta.env.PROD): void {
  const { pathname } = useLocation();
  const started = useRef(false);
  const firstPath = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || started.current) return;
    const first = firstPath.current === null;
    if (first) firstPath.current = pathname;
    if (!shouldCollectTelemetry(pathname)) return;
    started.current = true;
    if (first) vitals.start();
    else vitals.start(undefined, { loadMetrics: false });
  }, [enabled, pathname]);
}
