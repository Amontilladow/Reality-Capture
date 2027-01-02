import { useEffect, useState } from 'react';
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
// Reads a share link from the address's #fragment, then removes the key
// from the address bar. Returns whether a link was present at all.
function readShareHash(): { target: ReturnType<typeof parseShareHash>; hadLink: boolean } {
  const hash = window.location.hash;
  const hadLink = hash.includes('m4s=');
  const target = parseShareHash(hash);
  if (hadLink) history.replaceState(null, '', window.location.pathname + window.location.search);
  return { target, hadLink };
}

export default function SharePage({ embedded = false }: { embedded?: boolean } = {}) {
  // State, not a one-time read: pasting a second link into a tab already on
  // this page only changes the #fragment (no reload), and "Send your own
  // files" links back to this same page. Both used to leave the page stuck
  // ("This link is incomplete", or nothing happening) until a full reload
  // (user test 19 Dec 2026).
  const [link, setLink] = useState(readShareHash);
  useEffect(() => {
    const onHashChange = () => { if (window.location.hash.includes('m4s=')) setLink(readShareHash()); };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const target = link.target;
  const invalidLink = !target && link.hadLink;
  useDocumentTitle(target ? 'Receive files' : 'Send files');
  const signedIn = useAuthStore((s) => Boolean(s.accessToken));
  const hydrated = useAuthStore((s) => s.isHydrated);
  const [refresh, setRefresh] = useState(0);

  const supported = typeof RTCPeerConnection !== 'undefined' && Boolean(globalThis.crypto?.subtle);

  // On its own this is the whole page; inside the app the shell already has the main landmark.
  const Frame = embedded ? 'div' : 'main';
  return (
    <Frame className={embedded ? 'p-4 sm:p-6 flex flex-col items-center' : 'min-h-screen bg-base-950 flex flex-col items-center px-4 py-10'}>
      {!embedded && <div className="fixed top-4 right-4 z-10"><ThemeToggle /></div>}
      <div className="w-full max-w-xl flex flex-col gap-6">
        {!embedded && (
          <Link to="/" className="flex items-center gap-2 justify-center">
            <LogoMark className="w-9 h-9" alt="" />
            <Wordmark className="text-lg text-ink-100" />
          </Link>
        )}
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
        {(target || invalidLink) && (
          <p className="text-center text-xs text-ink-500">
            <Link to={embedded ? '/projects/share' : '/share'} onClick={() => setLink({ target: null, hadLink: false })} className="text-blueprint hover:underline">Send your own files</Link>
          </p>
        )}
      </div>
    </Frame>
  );
}
