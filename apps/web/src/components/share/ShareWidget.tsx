import { useEffect, useRef } from 'react';
import { useThemeStore } from '../../store/theme.store';

// Peer-to-peer file transfer widget served by the m4os-share service
// (apps/p2p-share). Files go browser to browser over WebRTC; nothing passes
// through M4OS servers. The widget runs in a cross-origin iframe created by
// the service's embed.js, so none of this app's state is reachable from it.
export const SHARE_ORIGIN = (import.meta.env.VITE_SHARE_ORIGIN as string | undefined) ?? 'https://share.m4os.com';
// Share links open on this app's /share page (key kept in the #fragment), not
// on the service's own domain. The service only honours https origins listed
// in its EMBED_ALLOWED_ORIGINS; anywhere else (local dev) it falls back to its
// own link, so this is safe to compute from the current origin.
export const shareReceiveBase = () => `${window.location.origin}/share`;

export type ShareEvent =
  | 'share-created'
  | 'peer-connected'
  | 'files-offered'
  | 'transfer-complete'
  | 'error';

interface ShareHandle {
  setTheme(theme: 'light' | 'dark'): void;
  destroy(): void;
}
interface ShareApi {
  mount(el: HTMLElement, opts: { theme?: string; receiveBase?: string; minHeight?: number }): ShareHandle;
}
declare global {
  interface Window {
    M4OSShare?: ShareApi;
  }
}

let loader: Promise<ShareApi> | null = null;
export function loadShareScript(origin = SHARE_ORIGIN): Promise<ShareApi> {
  if (window.M4OSShare) return Promise.resolve(window.M4OSShare);
  loader ??= new Promise<ShareApi>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `${origin}/embed.js`;
    s.async = true;
    s.onload = () => (window.M4OSShare ? resolve(window.M4OSShare) : reject(new Error('embed.js did not initialise')));
    s.onerror = () => {
      loader = null;
      s.remove();
      reject(new Error('Could not load the file sharing service'));
    };
    document.head.append(s);
  });
  return loader;
}

export function ShareWidget({
  onEvent,
  onLoadError,
}: {
  onEvent?: (type: ShareEvent, detail: unknown) => void;
  onLoadError?: (err: Error) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const handle = useRef<ShareHandle | null>(null);
  const theme = useThemeStore((s) => s.theme);
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const onLoadErrorRef = useRef(onLoadError);
  onLoadErrorRef.current = onLoadError;

  // Mount once. Theme changes are pushed live below: remounting would reload
  // the iframe and end any share in progress.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    loadShareScript()
      .then((api) => {
        if (cancelled) return;
        handle.current = api.mount(el, { theme: themeRef.current, receiveBase: shareReceiveBase(), minHeight: 300 });
      })
      .catch((err: Error) => { if (!cancelled) onLoadErrorRef.current?.(err); });

    const events: ShareEvent[] = ['share-created', 'peer-connected', 'files-offered', 'transfer-complete', 'error'];
    const listeners = events.map((type) => {
      const fn = (e: Event) => onEventRef.current?.(type, (e as CustomEvent).detail);
      el.addEventListener(`m4os-share:${type}`, fn);
      return [type, fn] as const;
    });
    return () => {
      cancelled = true;
      for (const [type, fn] of listeners) el.removeEventListener(`m4os-share:${type}`, fn);
      handle.current?.destroy();
      handle.current = null;
    };
  }, []);

  useEffect(() => {
    handle.current?.setTheme(theme);
  }, [theme]);

  return <div ref={ref} className="w-full" />;
}
