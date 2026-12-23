import { useState } from 'react';
import { apiErrorMessage } from '../../lib/api/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getWhatsAppConsent, setWhatsAppConsent } from '../../lib/api/notifications.api';

/**
 * WhatsApp drawing updates: an explicit, revocable opt-in with a country-coded number. It is deliberately
 * separate from the in-app notifications, which are mandatory for project members and cannot be switched off here.
 */
export function WhatsAppConsentCard() {
  const queryClient = useQueryClient();
  const consentQuery = useQuery({ queryKey: ['whatsapp-consent'], queryFn: getWhatsAppConsent });
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: setWhatsAppConsent,
    onSuccess: () => { setError(null); queryClient.invalidateQueries({ queryKey: ['whatsapp-consent'] }); },
    onError: (e: unknown) => setError(apiErrorMessage(e)),
  });
  const c = consentQuery.data;

  return (
    <div className="panel p-4 space-y-4" data-testid="whatsapp-consent-card">
      <div>
        <h3 className="text-sm font-semibold text-ink-100">WhatsApp drawing updates</h3>
        <p className="text-xs text-ink-500 mt-2">
          Receive a WhatsApp message when a drawing revision or status changes on a project you belong to. You are only messaged
          after you opt in here, and you can stop at any time. Notifications inside M4OS are always on for your projects and are not affected by this choice.
        </p>
      </div>
      {consentQuery.isLoading && <div className="text-xs text-ink-500">Loading…</div>}
      {c && c.optedIn && (
        <div className="space-y-2">
          <div className="text-xs text-ink-300">Opted in for +{c.phone}{c.consentedAt ? ` since ${new Date(c.consentedAt).toLocaleDateString()}` : ''}.</div>
          <button className="btn-secondary" disabled={mutation.isPending} onClick={() => mutation.mutate({ optIn: false })}>Stop WhatsApp updates</button>
        </div>
      )}
      {c && !c.optedIn && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); mutation.mutate({ optIn: true, phone }); }}>
          <label className="block text-xs text-ink-300" htmlFor="wa-phone">WhatsApp number with country code</label>
          <input id="wa-phone" className="field-input w-full max-w-xs" inputMode="tel" placeholder="+971 50 123 4567" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <p className="text-xs text-ink-500">By opting in you agree to receive drawing update messages on this number from M4OS.</p>
          <button type="submit" className="btn-primary" disabled={mutation.isPending || phone.trim().length < 8}>Opt in to WhatsApp updates</button>
          {c.optedOutAt && <div className="text-xs text-ink-500">You opted out on {new Date(c.optedOutAt).toLocaleDateString()}.</div>}
        </form>
      )}
      {error && <div role="alert" className="text-xs text-danger">{error}</div>}
    </div>
  );
}
