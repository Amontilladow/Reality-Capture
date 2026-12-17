import { io, type Socket } from 'socket.io-client';
import { useAuthStore } from '../store/auth.store';
import { refreshAccessToken } from './api/client';

// One Socket.io connection per gateway namespace (/chat, /notifications),
// authenticated with the current access token. It connects when the first
// component subscribes (not when this module is imported), and is torn down
// and reopened whenever the access token changes, including a silent
// refresh by api.ts's response interceptor, so it never sits on a stale
// token.

// ── Resolving the Socket.io server's base URL ──────────────────────────────
//
// API_BASE is the REST base (`/api/v1` in dev via the Vite proxy, or a full
// `VITE_API_BASE` URL in production). Each gateway is mounted as a
// Socket.io namespace off the API host's root, not under /api/v1, so this
// needs the *origin* the REST calls resolve to, not API_BASE itself.
//
// In production, VITE_API_BASE is set at build time to the deployed API's
// full URL (e.g. https://api.example.com/api/v1): stripping it down to
// its origin gives the right host for both REST and the socket.
//
// In dev, VITE_API_BASE is unset and API_BASE falls back to the *relative*
// path '/api/v1', proxied by Vite's dev server to http://localhost:3000
// (see apps/web/vite.config.ts `server.proxy['/api']`). That proxy entry
// only matches the '/api' prefix; Socket.io's own handshake (an initial
// HTTP long-poll to /socket.io/... followed by the websocket upgrade) does
// not go through that rule at all, since its path doesn't start with /api.
// So in dev there is no proxied path that gets a socket connection to the
// backend: it must connect directly to http://localhost:3000 (the same
// target the /api proxy rule itself points at), not through the Vite dev
// server on :5173.
function resolveSocketBaseUrl(): string {
  const envBase = import.meta.env.VITE_API_BASE as string | undefined;
  if (envBase && /^https?:\/\//i.test(envBase)) {
    return new URL(envBase).origin;
  }
  return 'http://localhost:3000';
}

const SOCKET_BASE_URL = resolveSocketBaseUrl();

export interface AuthSocket {
  /** For useSyncExternalStore: the listener runs whenever the socket instance changes. */
  subscribe(listener: () => void): () => void;
  getSnapshot(): Socket | null;
}

export function createAuthSocket(namespace: string): AuthSocket {
  let socket: Socket | null = null;
  let currentToken: string | null = null;
  // The token a server-side disconnect already triggered a refresh for, so a
  // socket the server keeps rejecting can't loop on /auth/refresh.
  let refreshedAfterDisconnect: string | null = null;
  let started = false;
  const listeners = new Set<() => void>();

  const notifyListeners = () => listeners.forEach((l) => l());

  function teardownSocket() {
    if (socket) {
      socket.disconnect();
      socket = null;
    }
    currentToken = null;
  }

  function connectSocket(token: string) {
    socket = io(`${SOCKET_BASE_URL}${namespace}`, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
    });
    currentToken = token;
    // The gateway re-checks the session on every event and drops the socket
    // once its access token expires (or the user/company is deactivated).
    // socket.io never auto-reconnects after a server-side disconnect, and a
    // user who only uses the socket may make no REST call to trigger
    // api.ts's 401 refresh, so refresh here. A new token reconnects via
    // syncSocketWithAuth(); a failed refresh signs the user out, as for REST.
    socket.on('disconnect', (reason) => {
      if (reason !== 'io server disconnect' || refreshedAfterDisconnect === token) return;
      refreshedAfterDisconnect = token;
      void refreshAccessToken();
    });
  }

  // No token: disconnected. A new or changed token: replace the socket.
  function syncSocketWithAuth() {
    const token = useAuthStore.getState().accessToken;
    if (!token) {
      if (socket) {
        teardownSocket();
        notifyListeners();
      }
      return;
    }
    if (socket && currentToken === token) return;
    teardownSocket();
    connectSocket(token);
    notifyListeners();
  }

  function start() {
    if (started) return;
    started = true;
    syncSocketWithAuth();
    useAuthStore.subscribe((state, prevState) => {
      if (state.accessToken !== prevState.accessToken) syncSocketWithAuth();
    });
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      start();
      return () => listeners.delete(listener);
    },
    getSnapshot: () => socket,
  };
}
