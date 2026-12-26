import axios, { AxiosError, type AxiosRequestConfig } from 'axios';
import type { ApiResponse, ApiError } from '@engineeringos/types';
import { useAuthStore } from '../../store/auth.store';

// In dev, requests go through the Vite dev proxy at /api -> http://localhost:3000/api/v1.
// In production (frontend and backend on separate hosts), VITE_API_BASE must point
// at the deployed API's full URL; set at build time, baked into the bundle by Vite.
export const API_BASE = import.meta.env.VITE_API_BASE ?? '/api/v1';

export const http = axios.create({
  baseURL: API_BASE,
  headers: { 'Content-Type': 'application/json' },
  // Sends the httpOnly refresh-token cookie on same-site/CORS requests to
  // the API origin. Harmless on routes that ignore it; required for
  // /auth/refresh and /auth/logout, which read it server-side.
  withCredentials: true,
});

// Ordinary JSON requests give up after 60 s instead of leaving a screen hanging on a dead connection.
// Uploads (FormData/Blob bodies) and downloads (blob/arraybuffer) can legitimately take far longer, and
// a call that sets its own timeout keeps it; those are left without one here.
export const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;

export function needsDefaultTimeout(config: Pick<AxiosRequestConfig, 'timeout' | 'data' | 'responseType'>): boolean {
  if (config.timeout) return false;
  if (config.responseType && config.responseType !== 'json' && config.responseType !== 'text') return false;
  const body = config.data;
  if (typeof FormData !== 'undefined' && body instanceof FormData) return false;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return false;
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return false;
  return true;
}

http.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers = config.headers ?? {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  if (needsDefaultTimeout(config)) config.timeout = DEFAULT_REQUEST_TIMEOUT_MS;
  return config;
});

// Single-flight refresh: if multiple requests 401 at once, only refresh once.
let refreshPromise: Promise<string | null> | null = null;

// No refreshToken to pass: the API reads it from the httpOnly cookie
// `withCredentials: true` above already sends along. Exported so
// bootstrapSession() (called once on app start) can reuse the identical
// single-flight logic to re-establish a session after a page reload, since
// the access token itself was never persisted.
// Cross-tab safety: the refresh cookie is rotated on every refresh, so two tabs refreshing at the same
// moment would both send the same cookie and the second would be refused ("Invalid or expired refresh
// token"), which used to sign the user out of that tab. A Web Lock makes tabs refresh one at a time;
// the tab that waits sends the cookie the first tab just received. Falls back to no lock where the
// Web Locks API is unavailable.
function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
  if (!locks?.request) return fn();
  return locks.request('eos-auth-refresh', fn) as Promise<T>;
}

export async function refreshAccessToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = withRefreshLock(() =>
      axios.post<ApiResponse<{ tokens: { accessToken: string; expiresIn: number } }>>(
        `${API_BASE}/auth/refresh`,
        {},
        { withCredentials: true },
      ),
    )
      .then((res) => {
        const { accessToken } = res.data.data.tokens;
        useAuthStore.getState().setAccessToken(accessToken);
        return accessToken;
      })
      .catch((err: unknown) => {
        // Sign out only when the server actually refused the session (401/403). A network drop
        // (laptop sleep, Wi-Fi change) or a 5xx during a deploy no longer signs the user out; the
        // next request simply tries the refresh again.
        const status = axios.isAxiosError(err) ? err.response?.status : undefined;
        if (status === 401 || status === 403) useAuthStore.getState().clear();
        return null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

// Re-establishes a session on app load from the httpOnly refresh cookie,
// since the access token itself is kept in memory only and doesn't survive
// a page reload. Call once at startup; safe to call when there's no cookie
// at all (a logged-out visitor): it just resolves with null and
// ProtectedRoute sends them to /login as before.
// Re-reads the signed-in person from the server and updates the saved copy when their role, name or approval
// state changed (an admin may have changed their position since they signed in). Failures are ignored: the saved
// copy stays until the next attempt. Returns true when the saved copy changed.
export async function refreshCurrentUser(): Promise<boolean> {
  const stored = useAuthStore.getState().user;
  if (!stored || !useAuthStore.getState().accessToken) return false;
  try {
    const me = await apiGet<{
      id: string; companyId: string; companyRole: typeof stored.companyRole;
      firstName: string; lastName: string; pendingApproval: boolean;
    }>('/auth/me');
    if (me.id !== stored.id) return false;
    const next = {
      ...stored,
      companyId: me.companyId, companyRole: me.companyRole,
      firstName: me.firstName, lastName: me.lastName, pendingApproval: me.pendingApproval,
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).some((k) => next[k] !== stored[k]);
    if (changed) useAuthStore.getState().setUser(next);
    return changed;
  } catch {
    return false;
  }
}

export async function bootstrapSession(): Promise<void> {
  const token = await refreshAccessToken();
  // The stored user is a copy saved at sign-in. If it still says pending, ask the server and wait: an admin may have
  // approved this person since, and the flag would otherwise keep them on the waiting screen forever. For everyone
  // else the same check runs in the background so a changed role or name shows up without signing out.
  const stored = useAuthStore.getState().user;
  if (token && stored?.pendingApproval) await refreshCurrentUser();
  else if (token) void refreshCurrentUser();
  useAuthStore.getState().setHydrated();
}

http.interceptors.response.use(
  (res) => res,
  async (error: AxiosError<ApiError>) => {
    const original = error.config as (AxiosRequestConfig & { _retried?: boolean }) | undefined;

    if (error.response?.status === 401 && original && !original._retried && !original.url?.includes('/auth/')) {
      original._retried = true;
      const newToken = await refreshAccessToken();
      if (newToken) {
        original.headers = { ...(original.headers ?? {}), Authorization: `Bearer ${newToken}` };
        return http.request(original);
      }
    }
    return Promise.reject(error);
  },
);

export function apiErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as ApiError | undefined;
    if (data?.error?.message) return data.error.message;
    if (err.message) return err.message;
  }
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Please try again.';
}

// Unwraps the { data, meta, error } envelope every endpoint returns.
export async function apiGet<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  const res = await http.get<ApiResponse<T>>(url, config);
  return res.data.data;
}
export async function apiPost<T>(url: string, body?: unknown, config?: AxiosRequestConfig): Promise<T> {
  const res = await http.post<ApiResponse<T>>(url, body, config);
  return res.data.data;
}
export async function apiPatch<T>(url: string, body?: unknown, config?: AxiosRequestConfig): Promise<T> {
  const res = await http.patch<ApiResponse<T>>(url, body, config);
  return res.data.data;
}
export async function apiPut<T>(url: string, body?: unknown, config?: AxiosRequestConfig): Promise<T> {
  const res = await http.put<ApiResponse<T>>(url, body, config);
  return res.data.data;
}
/** Body of endpoints that only confirm an action, e.g. most DELETEs. */
export interface MessageResponse { message: string }

export async function apiDelete<T>(url: string, config?: AxiosRequestConfig): Promise<T> {
  const res = await http.delete<ApiResponse<T>>(url, config);
  return res.data.data;
}

function saveBlob(blob: Blob, filename: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(blobUrl);
}

// Downloads a binary response (e.g. a generated PDF) and saves it via the
// browser, the same way a normal <a href download> would. Goes through the
// same authenticated `http` instance as every other call here, since these
// endpoints require the same auth header everything else already gets;
// unlike the S3 downloads elsewhere in this app (those are presigned URLs
// with their own auth baked in and don't need this).
// Resolves to the response headers, for exports that report side notes
// (see exportWarnings) alongside the file.
export async function apiDownload(url: string, filename: string): Promise<Record<string, unknown>> {
  const res = await http.get(url, { responseType: 'blob' });
  saveBlob(res.data as Blob, filename);
  return res.headers as Record<string, unknown>;
}

/** Warnings an export sent in X-Export-Warnings (URI-encoded JSON array), e.g. an image it could not embed. */
export function exportWarnings(headers: Record<string, unknown>): string[] {
  const raw = headers['x-export-warnings'];
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(raw));
    return Array.isArray(parsed) ? parsed.filter((w): w is string => typeof w === 'string') : [];
  } catch {
    return [];
  }
}

// Fetches a binary response into memory (for in-page preview) without saving it.
export async function apiFetchBlob(url: string): Promise<ArrayBuffer> {
  const res = await http.get(url, { responseType: 'arraybuffer' });
  return res.data as ArrayBuffer;
}

// Same as apiDownload(), but POSTs a body first; for exports whose input
// (e.g. a bulk selection of issue ids) doesn't belong in a query string.
export async function apiDownloadPost(url: string, body: unknown, filename: string): Promise<void> {
  const res = await http.post(url, body, { responseType: 'blob' });
  saveBlob(res.data as Blob, filename);
}

// Meta (pagination) alongside data, for list endpoints.
export async function apiGetWithMeta<T>(
  url: string,
  config?: AxiosRequestConfig,
): Promise<{ data: T; meta: ApiResponse<T>['meta'] }> {
  const res = await http.get<ApiResponse<T>>(url, config);
  return { data: res.data.data, meta: res.data.meta };
}

/**
 * One readable line for a bulk delete that removed some items but not all, or null when
 * everything went. Bulk deletes answer 200 with a failures list, so without this the page
 * cleared the selection and the items that stayed behind gave no reason at all.
 */
export function bulkDeleteNote(
  result: { deleted?: number; failed?: number; failures?: { id: string; reason: string }[] } | undefined,
  nameOf: (id: string) => string | undefined,
): string | null {
  const failures = result?.failures ?? [];
  const failed = result?.failed ?? failures.length;
  if (!failed) return null;
  const reasons = failures.slice(0, 3).map((f) => `${nameOf(f.id) ?? 'One item'}: ${f.reason}`);
  const more = failures.length > 3 ? ` (+${failures.length - 3} more)` : '';
  return `${failed} couldn't be deleted. ${reasons.join(' ')}${more}`.trim();
}
