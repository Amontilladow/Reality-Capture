import { Navigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { usePlatformOwnerStatus } from '../lib/hooks/use-platform-owner';

// Pages only the platform owner may open (Company settings). Anyone else is sent to the project list.
// Presentation only: the API authorises every request itself.
export function RequirePlatformOwner({ children }: { children: ReactNode }) {
  const owner = usePlatformOwnerStatus();
  if (owner.isLoading) return null;
  return owner.data?.isOwner === true ? <>{children}</> : <Navigate to="/projects" replace />;
}
