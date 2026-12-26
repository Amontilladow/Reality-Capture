import type { ReactNode } from 'react';
import { useRealityCapture } from '../../lib/hooks/use-reality-capture';

/** Draws the Reality Capture page for those who have it, and the earlier page for everyone else. */
export function RealityGate({ on, off }: { on: ReactNode; off: ReactNode }) {
  const { enabled, loading } = useRealityCapture();
  if (loading) return <p className="p-6 text-sm text-ink-500">Loading…</p>;
  return <>{enabled ? on : off}</>;
}
