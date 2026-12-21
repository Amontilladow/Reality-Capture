import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { disablePush, enablePush, getPushPublicKey, getPushState, type PushState } from '../../lib/push';
import { apiErrorMessage } from '../../lib/api/client';

// "Notifications on this device": switches phone/browser push on or off
// for the device being used. Hidden entirely while push isn't set up on
// this deployment (no public key yet).
export function PushNotificationsCard() {
  const keyQuery = useQuery({ queryKey: ['push-public-key'], queryFn: getPushPublicKey, staleTime: 60 * 60 * 1000 });
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (keyQuery.isSuccess) {
      getPushState(keyQuery.data).then(setState).catch(() => setState('unsupported'));
    }
  }, [keyQuery.isSuccess, keyQuery.data]);

  if (!state || state === 'unavailable') return null;

  async function run(action: () => Promise<PushState>) {
    setBusy(true);
    setError('');
    try {
      setState(await action());
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const message: Record<Exclude<PushState, 'unavailable'>, string> = {
    on: 'Notifications are on for this device. You’ll get them even when M4OS is closed.',
    off: 'Get a phone or desktop notification whenever something new needs your attention, even when M4OS is closed.',
    blocked: 'Notifications are blocked for M4OS in this browser. Allow them in the browser’s site settings, then come back here.',
    unsupported: 'This browser can’t show notifications from websites. Try Chrome, Edge or Safari.',
    'ios-install': 'On iPhone or iPad: tap Share, then “Add to Home Screen”, open M4OS from the home screen, and switch notifications on there.',
  };

  return (
    <div className="panel p-4 flex flex-col sm:flex-row sm:items-center gap-4 justify-between">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-ink-100">Notifications on this device</h3>
        <p className="text-xs text-ink-300">{message[state]}</p>
        {error && <p className="field-error">{error}</p>}
      </div>
      {state === 'off' && (
        <button type="button" className="btn-primary !px-4 !py-2 shrink-0" disabled={busy} onClick={() => run(() => enablePush(keyQuery.data!))}>
          {busy ? 'Turning on…' : 'Turn on'}
        </button>
      )}
      {state === 'on' && (
        <button type="button" className="btn-secondary !px-4 !py-2 shrink-0" disabled={busy} onClick={() => run(disablePush)}>
          {busy ? 'Turning off…' : 'Turn off'}
        </button>
      )}
    </div>
  );
}
