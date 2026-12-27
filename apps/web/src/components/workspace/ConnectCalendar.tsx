import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { Menu, type MenuItem } from '../ui/Menu';
import {
  listCalendarConnections, getCalendarAuthorizeUrl, disconnectCalendar, connectCaldav,
  CALENDAR_PROVIDER_LABEL, type CalendarProvider,
} from '../../lib/api/workspace.api';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { meKeys } from '../../lib/query-keys';

// "+ Connect calendar": optionally link your own Google or Outlook
// calendar so your meetings show beside your project deadlines. Read-only:
// RealityCapture never creates or changes events there. A provider your
// organisation hasn't set up yet is shown, but disabled, with the reason.
export function ConnectCalendar({ compact = false }: { compact?: boolean }) {
  const qc = useQueryClient();
  const [caldavOpen, setCaldavOpen] = useState(false);
  const connections = useQuery({ queryKey: meKeys.calendarConnections(), queryFn: listCalendarConnections, staleTime: 60_000 });
  const connect = useMutation({
    mutationFn: (p: CalendarProvider) => getCalendarAuthorizeUrl(p),
    // Off to the provider's consent screen; it sends the browser back to My calendar.
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (e) => showToast(apiErrorMessage(e), 'danger'),
  });
  const disconnect = useMutation({
    mutationFn: (p: CalendarProvider) => disconnectCalendar(p),
    onSuccess: (_d, p) => {
      qc.invalidateQueries({ queryKey: meKeys.all() });
      showToast(`${CALENDAR_PROVIDER_LABEL[p]} disconnected`, 'success');
    },
    onError: (e) => showToast(apiErrorMessage(e), 'danger'),
  });

  const list = connections.data ?? [];
  const connected = list.filter((c) => c.connected);
  const available: MenuItem[] = list.filter((c) => !c.connected).map((c) => ({
    label: c.configured ? CALENDAR_PROVIDER_LABEL[c.provider] : `${short(c.provider)}: not set up yet`,
    icon: <ProviderIcon provider={c.provider} />,
    disabled: !c.configured,
    onSelect: () => (c.provider === 'caldav' ? setCaldavOpen(true) : connect.mutate(c.provider)),
  }));
  const connectedItems: MenuItem[] = connected.map((c) => ({
    label: `Disconnect ${short(c.provider)}`,
    icon: <ProviderIcon provider={c.provider} />,
    danger: true,
    onSelect: () => disconnect.mutate(c.provider),
  }));
  const sections = [
    ...(available.length ? [{ heading: 'Connect (read-only)', items: available }] : []),
    ...(connectedItems.length ? [{ heading: 'Connected', items: connectedItems }] : []),
  ];

  if (connections.isError || list.length === 0) return null;
  const label = connected.length
    ? `${connected.map((c) => short(c.provider)).join(' + ')} connected`
    : '+ Connect calendar';
  return (
    <>
    <CaldavDialog open={caldavOpen} onClose={() => setCaldavOpen(false)} />
    <Menu
      label="Connect calendar"
      align="right"
      buttonClassName={compact ? 'h-8 px-2 rounded-lg text-xs font-medium text-blueprint hover:bg-ink-100/5' : 'btn-secondary'}
      buttonContent={
        <>
          {connected.length > 0 && <span aria-hidden="true" className="w-2 h-2 rounded-full bg-ok" />}
          {label}
        </>
      }
      sections={sections}
    />
    </>
  );
}

function ProviderIcon({ provider }: { provider: CalendarProvider }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" strokeLinecap="round" />
      <text x="12" y="19" textAnchor="middle" fontSize="7" fill="currentColor" stroke="none" fontWeight="700">
        {provider === 'google_calendar' ? 'G' : provider === 'caldav' ? 'C' : 'O'}
      </text>
    </svg>
  );
}

const short = (p: CalendarProvider) => (p === 'google_calendar' ? 'Google' : p === 'caldav' ? 'CalDAV' : 'Outlook');

// CalDAV has no consent screen: the address of one calendar plus an app
// password (never the main account password). The server checks both before
// anything is saved, and only reads events; it never changes the calendar.
function CaldavDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [calendarUrl, setCalendarUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const save = useMutation({
    mutationFn: () => connectCaldav({ calendarUrl: calendarUrl.trim(), username: username.trim(), password }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: meKeys.all() });
      showToast('CalDAV calendar connected. Your meetings now show here.', 'success');
      setPassword('');
      onClose();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };
  return (
    <Modal open={open} onClose={onClose} title="Connect a CalDAV calendar">
      <form onSubmit={submit} className="p-4 sm:p-6 space-y-4">
        <p className="text-sm text-ink-500">
          Read-only: RealityCapture only reads your meetings and never changes the calendar. Use an app password,
          not your main password. The server must be reachable over https.
        </p>
        <div>
          <label htmlFor="caldav-url" className="field-label">Calendar address</label>
          <input id="caldav-url" className="field-input" type="url" required placeholder="https://cal.example.com/you/work/"
            value={calendarUrl} onChange={(e) => setCalendarUrl(e.target.value)} autoComplete="off" />
        </div>
        <div>
          <label htmlFor="caldav-user" className="field-label">Username</label>
          <input id="caldav-user" className="field-input" required value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
        </div>
        <div>
          <label htmlFor="caldav-pass" className="field-label">App password</label>
          <input id="caldav-pass" className="field-input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </div>
        {save.isError && <p role="alert" className="text-sm text-danger">{apiErrorMessage(save.error)}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Checking…' : 'Connect'}</button>
        </div>
      </form>
    </Modal>
  );
}
