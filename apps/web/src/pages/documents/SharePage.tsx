import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../../lib/hooks/use-document-title';
import { LogoMark, Wordmark } from '../../components/ui/LogoMark';
import { ThemeToggle } from '../../components/ui/ThemeToggle';
import { useAuthStore } from '../../store/auth.store';
import { parseShareHash } from '../../lib/share/crypto';
import { SendPanel } from '../../components/share/SendPanel';
import { ReceivePanel } from '../../components/share/ReceivePanel';
import { MyShares } from '../../components/share/MyShares';

// M4OS Share. Public: anyone can send live and anyone with a link can
// download. Keeping a link working after the tab closes (encrypted upload,
// 3 GB, 15 days, 20 GB per user) needs a signed-in user. Links look like
// /share#m4s=<id>.<key>; the key stays in the #fragment, is removed from the
// address bar on arrival, and never reaches any server.
// Deliberately outside ProtectedRoute/AppShell, like the external RFI and
// document pages.
export default function SharePage() {
  const target = useMemo(() => {
    const parsed = parseShareHash(window.location.hash);
    if (window.location.hash.includes('m4s=')) history.replaceState(null, '', window.location.pathname + window.location.search);
    return parsed;
  }, []);
  const invalidLink = !target && window.location.hash.includes('m4s=');
  useDocumentTitle(target ? 'Receive files' : 'Send files');
  const signedIn = useAuthStore((s) => Boolean(s.accessToken));
  const hydrated = useAuthStore((s) => s.isHydrated);
  const [refresh, setRefresh] = useState(0);

  const supported = typeof RTCPeerConnection !== 'undefined' && Boolean(globalThis.crypto?.subtle);

  return (
    <div className="min-h-screen bg-base-950 flex flex-col items-center px-4 py-10">
      <div className="fixed top-4 right-4 z-10"><ThemeToggle /></div>
      <div className="w-full max-w-xl flex flex-col gap-6">
        <Link to="/" className="flex items-center gap-2 justify-center">
          <LogoMark className="w-9 h-9" />
          <Wordmark className="font-semibold tracking-tight text-ink-100" />
        </Link>
        <div className="text-center">
          <h1 className="text-xl font-semibold text-ink-100">{target ? 'Files for you' : 'Send files directly'}</h1>
          <p className="text-sm text-ink-500 mt-2">End-to-end encrypted. Only people with the link can open the files.</p>
        </div>
        <div className="panel p-6">
          {!supported ? (
            <p className="text-sm text-danger">This browser can't do encrypted direct transfers. Please use a current version of Chrome, Edge, Firefox or Safari.</p>
          ) : invalidLink ? (
            <p className="text-sm text-danger">This link is incomplete. Ask the sender to copy the whole link, including the part after "#".</p>
          ) : target ? (
            <ReceivePanel id={target.id} rawKey={target.rawKey} />
          ) : hydrated ? (
            <SendPanel signedIn={signedIn} onStoredChange={() => setRefresh((n) => n + 1)} />
          ) : null}
        </div>
        {!target && signedIn && supported && <div className="panel p-6"><MyShares refreshKey={refresh} /></div>}
        {target && <p className="text-center text-xs text-ink-500"><Link to="/share" className="text-signal hover:underline">Send your own files</Link></p>}
      </div>
    </div>
  );
}
