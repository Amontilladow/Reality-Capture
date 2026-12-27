import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CompanyRole } from '@engineeringos/types';
import { useNavigate } from 'react-router-dom';
import { AuthLayout } from './auth/AuthLayout';
import { fetchMe, logout as apiLogout } from '../lib/api/auth.api';
import { settleWithin, SIGN_OUT_STEP_TIMEOUT_MS } from '../lib/settle-within';
import { useAuthStore } from '../store/auth.store';
import { refreshAccessToken } from '../lib/api/client';
import { COMPANY_ROLE_LABELS } from '../lib/constants/issue-constants';
import { meKeys } from '../lib/query-keys';

// The only screen a pending-approval user can ever reach; the backend's
// PendingApprovalGuard blocks everything except GET /auth/me and
// POST /auth/logout regardless of what route the frontend tries to render,
// so this is the real, enforced dead end, not just a UI convenience.
export default function PendingApproval() {
  const navigate = useNavigate();
  const { clear } = useAuthStore();

  // Checks every 15 seconds and whenever the tab regains focus, so approval takes effect without signing out and in.
  const meQuery = useQuery({ queryKey: meKeys.all(), queryFn: fetchMe, refetchInterval: 15_000, refetchOnWindowFocus: true });

  // Once approved, the stored session still says "pending" (it was written at sign-up and is never re-read). Get a
  // fresh access token, store the approved state and go in.
  useEffect(() => {
    const me = meQuery.data;
    if (!me || me.pendingApproval) return;
    let cancelled = false;
    (async () => {
      await refreshAccessToken();
      const store = useAuthStore.getState();
      if (cancelled || !store.user) return;
      store.setUser({ ...store.user, companyRole: me.companyRole, pendingApproval: false });
      navigate('/projects', { replace: true });
    })();
    return () => { cancelled = true; };
  }, [meQuery.data, navigate]);

  async function handleLogout() {
    // Best-effort and capped, so a slow network never leaves Sign out stuck.
    await settleWithin(apiLogout(), SIGN_OUT_STEP_TIMEOUT_MS);
    clear();
    navigate('/login', { replace: true });
  }

  const requestedRole = meQuery.data?.requestedCompanyRole as CompanyRole | undefined;

  return (
    <AuthLayout title="Awaiting approval" subtitle="Your account is set up, but not active yet.">
      <div className="space-y-4 text-sm text-ink-300">
        <p>
          An administrator needs to review and approve your account before you can use the workspace.
        </p>
        {requestedRole && (
          <p className="text-ink-500">
            You requested: <span className="text-ink-100">{COMPANY_ROLE_LABELS[requestedRole] ?? requestedRole}</span>
          </p>
        )}
        <p className="text-xs text-ink-500">
          There’s nothing to do here. Check back later, or contact whoever invited you.
        </p>
        <button onClick={handleLogout} className="btn-secondary w-full">
          Sign out
        </button>
      </div>
    </AuthLayout>
  );
}
