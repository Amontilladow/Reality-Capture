import { Suspense, lazy, useState } from 'react';
import type { JoinResult } from '../../lib/api/meetings.api';

const MeetingRoom = lazy(() => import('./MeetingRoom'));

// Pre-join choices, then the room. Shared by the signed-in meeting page and the guest page, so both behave the same.
export function JoinPanel({ title, onJoin, joining, error, children, joinLabel = 'Join meeting', headerExtra, onLeft, lobbyClassName = '' }: {
  title: string;
  onJoin: () => Promise<JoinResult>;
  joining?: boolean;
  error?: string;
  children?: React.ReactNode;
  joinLabel?: string;
  headerExtra?: (join: JoinResult) => React.ReactNode;
  onLeft?: () => void;
  lobbyClassName?: string;
}) {
  const [camera, setCamera] = useState(false);
  const [microphone, setMicrophone] = useState(true);
  const [session, setSession] = useState<JoinResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');
  const [roomError, setRoomError] = useState('');

  const start = async () => {
    setBusy(true); setLocalError(''); setRoomError('');
    try { setSession(await onJoin()); }
    catch (e) { setLocalError(e instanceof Error ? e.message : 'Could not join.'); }
    finally { setBusy(false); }
  };

  if (session) {
    return (
      <div className="flex flex-col h-[calc(100vh-4rem)] min-h-96">
        <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-base-600/60 bg-base-950/60">
          <div className="min-w-0"><div className="text-sm font-medium text-ink-100 truncate">{title}</div><div className="text-xs text-ink-500 truncate">Joined as {session.displayName}</div></div>
          <div className="flex items-center gap-2">{headerExtra?.(session)}</div>
        </div>
        {roomError && <div className="px-4 py-2 text-xs text-warn" role="alert">{roomError}</div>}
        <div className="flex-1 min-h-0">
          <Suspense fallback={<p className="p-4 text-sm text-ink-500">Starting the room…</p>}>
            <MeetingRoom
              serverUrl={session.serverUrl}
              token={session.token}
              audio={microphone}
              video={camera}
              onError={setRoomError}
              onDisconnected={() => { setSession(null); onLeft?.(); }}
            />
          </Suspense>
        </div>
      </div>
    );
  }

  return (
    <div className={`panel p-4 space-y-4 max-w-lg ${lobbyClassName}`}>
      {children}
      <fieldset className="space-y-2">
        <legend className="field-label">Join with</legend>
        <label className="flex items-center gap-2 text-sm text-ink-100"><input type="checkbox" checked={microphone} onChange={(e) => setMicrophone(e.target.checked)} /> Microphone on</label>
        <label className="flex items-center gap-2 text-sm text-ink-100"><input type="checkbox" checked={camera} onChange={(e) => setCamera(e.target.checked)} /> Camera on</label>
        <p className="text-xs text-ink-500">Your browser will ask for permission. You can change both once you are in.</p>
      </fieldset>
      <button type="button" className="btn-primary !px-4 !py-2" disabled={busy || joining} onClick={() => void start()}>{busy ? 'Joining…' : joinLabel}</button>
      {(localError || error) && <p className="text-xs text-danger" role="alert">{localError || error}</p>}
      {roomError && <p className="text-xs text-warn" role="alert">{roomError}</p>}
    </div>
  );
}
