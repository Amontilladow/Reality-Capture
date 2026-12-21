import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuthStore } from '../store/auth.store';

// Wraps the pages only a super admin may open (Workforce, Company settings, SharePoint integration). Anyone else
// who types the address is sent back to the project list. Presentation only: the API re-authorises every request.
export function RequireSuperAdmin({ children }: { children: ReactNode }) {
  const isSuperAdmin = useAuthStore((s) => s.user?.companyRole === 'super_admin');
  return isSuperAdmin ? <>{children}</> : <Navigate to="/projects" replace />;
}
