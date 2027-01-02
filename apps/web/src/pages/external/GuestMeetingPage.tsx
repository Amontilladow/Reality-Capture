import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiErrorMessage } from '../../lib/api/client';
import { getGuestInvitation, guestJoinMeeting } from '../../lib/api/meetings.api';
import { useDocumentTitle } from '../../lib/hooks/use-document-title';
import { JoinPanel } from '../../components/meetings/JoinPanel';
import { LogoMark, Wordmark } from '../../components/ui/LogoMark';
import { ThemeToggle } from '../../components/ui/ThemeToggle';

// Where a guest invitation lands. Outside ProtectedRoute on purpose: a guest has no M4OS account. The link is the
// only credential, it expires, and the host can turn it off.
export default function GuestMeetingPage() {
  const { token = '' } = useParams<{ token: string }>();
  const [name, setName] = useState('');
  const [entered, setEntered] = useState(false);
  const info = useQuery({ queryKey: ['guest-meeting', token], queryFn: () => getGuestInvitation(token), retry: false, enabled: Boolean(token) });
  useDocumentTitle(info.data?.title ?? 'Meeting invitation');

  // A guest link is a private address, not something for a search engine to list.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots'; meta.content = 'noindex, nofollow';
    const ref = document.createElement('meta');
    ref.name = 'referrer'; ref.content = 'no-referrer';
    document.head.append(meta, ref);
    return () => { meta.remove(); ref.remove(); };
  }, []);

  const valid = name.trim().length >= 2;

  return (
    <main className="min-h-screen bg-base-950 flex flex-col items-center px-4 py-6">
      <div className="fixed top-4 right-4 z-10"><ThemeToggle /></div>
      <div className={`w-full space-y-4 ${entered ? 'max-w-6xl' : 'max-w-lg pt-4'}`}>
        <div className="flex items-center gap-2 justify-center">
          <LogoMark className="w-9 h-9" />
          <div className="leading-tight"><div className="text-base font-semibold text-ink-100">Meeting invitation</div><div className="text-xs text-ink-500">by <Wordmark /></div></div>
        </div>
        {info.isLoading && <p className="text-sm text-ink-500 text-center">Opening…</p>}
        {info.isError && <><h1 className="sr-only">This link does not work</h1><div className="panel p-4 text-sm text-danger" role="alert">{apiErrorMessage(info.error)}</div></>}
        {info.data && !info.data.available && <div className="panel p-4 text-sm text-warn" role="status">Video meetings are not available right now. Please try again later.</div>}
        {info.data && info.data.available && (
          <JoinPanel
            title={info.data.title}
            joinLabel="Join as guest"
            onJoin={async () => {
              if (!valid) throw new Error('Please enter your name.');
              try { const r = await guestJoinMeeting(token, name.trim()); setEntered(true); return r; }
              catch (e) { throw new Error(apiErrorMessage(e)); }
            }}
            onLeft={() => setEntered(false)}
          >
            <div className="space-y-4">
              <div><div className="text-xs text-ink-500">You are invited to</div><h1 className="text-xl text-ink-100 break-words">{info.data.title}</h1></div>
              <div>
                <label className="field-label" htmlFor="guest-name">Your name</label>
                <input id="guest-name" className="field-input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name shown to everyone" autoComplete="name" />
              </div>
              <p className="text-xs text-ink-500">You join in this browser. No account is needed. This link works until {new Date(info.data.expiresAt).toLocaleString()}.</p>
            </div>
          </JoinPanel>
        )}
      </div>
    </main>
  );
}
