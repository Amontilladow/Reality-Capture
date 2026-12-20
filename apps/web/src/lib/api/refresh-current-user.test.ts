import { describe, it, expect, beforeEach } from 'vitest';
import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { http, refreshCurrentUser } from './client';
import { useAuthStore } from '../../store/auth.store';
import type { AuthenticatedUser } from '@engineeringos/types';

// A position changed by an admin must show in the sidebar and in role-gated buttons without signing out:
// the saved copy of the user is re-read from /auth/me.
let meReply: { status: number; data: unknown };
const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  if (meReply.status >= 400) throw Object.assign(new Error('failed'), { isAxiosError: true, response: { status: meReply.status } });
  return { data: meReply.data, status: 200, statusText: '', headers: {}, config, request: {} } as never;
};

const saved = {
  id: 'u1', email: 'i@x.com', companyId: 'c1', companyRole: 'bim_coordinator',
  firstName: 'Ibrahim', lastName: 'T', pendingApproval: false,
} as unknown as AuthenticatedUser;
const me = (over: Record<string, unknown>) => ({ status: 200, data: { data: { ...saved, ...over }, error: null } });

beforeEach(() => {
  http.defaults.adapter = adapter; axios.defaults.adapter = adapter;
  useAuthStore.setState({ accessToken: 'tok', user: { ...saved } });
});

describe('refreshCurrentUser', () => {
  it('updates the saved role when an admin has changed it', async () => {
    meReply = me({ companyRole: 'technical_coordinator' });
    expect(await refreshCurrentUser()).toBe(true);
    expect(useAuthStore.getState().user?.companyRole).toBe('technical_coordinator');
    expect(localStorage.getItem('eos.user')).toContain('technical_coordinator');
  });

  it('changes nothing when the server agrees', async () => {
    meReply = me({});
    expect(await refreshCurrentUser()).toBe(false);
  });

  it('keeps the saved copy when the request fails', async () => {
    meReply = { status: 503, data: {} };
    expect(await refreshCurrentUser()).toBe(false);
    expect(useAuthStore.getState().user?.companyRole).toBe('bim_coordinator');
  });

  it('ignores an answer for a different user', async () => {
    meReply = me({ id: 'other', companyRole: 'super_admin' });
    expect(await refreshCurrentUser()).toBe(false);
    expect(useAuthStore.getState().user?.companyRole).toBe('bim_coordinator');
  });

  it('does nothing when signed out', async () => {
    useAuthStore.setState({ accessToken: null });
    meReply = me({ companyRole: 'super_admin' });
    expect(await refreshCurrentUser()).toBe(false);
  });
});
