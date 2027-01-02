import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { JoinPanel } from '../../components/meetings/JoinPanel';
import { apiErrorMessage } from '../../lib/api/client';
import { getAssignableMembers } from '../../lib/api/projects.api';
import { projectKeys, meetingKeys } from '../../lib/query-keys';
import { useAuthStore } from '../../store/auth.store';
import {
  createMeetingInvitation, endMeeting, inviteMeetingMembers, formatDuration, getMeeting, guestMeetingUrl, joinMeeting, removeMeetingParticipant, revokeMeetingInvitation, type InvitationCreated,
} from '../../lib/api/meetings.api';
import { Listbox } from '../../components/ui/Listbox';

// One meeting: join it, and (for the host) invite guests, see who is in, remove people and end it.
export default function MeetingDetailPage() {
  const { projectId = '', meetingId = '' } = useParams<{ projectId: string; meetingId: string }>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [hours, setHours] = useState(24);
  const [label, setLabel] = useState('');
  const [fresh, setFresh] = useState<InvitationCreated | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [pick, setPick] = useState<string[]>([]);
  const [find, setFind] = useState('');
  const [sent, setSent] = useState('');
  const myId = useAuthStore((st) => st.user?.id);

  const meeting = useQuery({ queryKey: ['meeting', meetingId], queryFn: () => getMeeting(meetingId), enabled: Boolean(meetingId), refetchInterval: 10_000 });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['meeting', meetingId] }); void qc.invalidateQueries({ queryKey: meetingKeys.list(projectId) }); };

  const invite = useMutation({
    mutationFn: () => createMeetingInvitation(meetingId, { expiresInHours: hours, label: label.trim() || undefined }),
    onSuccess: (r) => { setFresh(r); setLabel(''); setError(''); setCopied(false); refresh(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const people = useQuery({ queryKey: projectKeys.assignableMembers(projectId), queryFn: () => getAssignableMembers(projectId), enabled: Boolean(projectId) && Boolean(meeting.data?.isHost) });
  const invitePeople = useMutation({
    mutationFn: () => inviteMeetingMembers(meetingId, pick),
    onSuccess: (r) => { setSent(`${r.invited} ${r.invited === 1 ? 'colleague was' : 'colleagues were'} notified${r.skippedUserIds.length ? `; ${r.skippedUserIds.length} skipped (no access to this project)` : ''}.`); setPick([]); setError(''); refresh(); },
    onError: (e) => setError(apiErrorMessage(e)),
  });
  const revoke = useMutation({ mutationFn: (id: string) => revokeMeetingInvitation(meetingId, id), onSuccess: refresh, onError: (e) => setError(apiErrorMessage(e)) });
  const remove = useMutation({ mutationFn: (id: string) => removeMeetingParticipant(meetingId, id), onSuccess: refresh, onError: (e) => setError(apiErrorMessage(e)) });
  const end = useMutation({ mutationFn: () => endMeeting(meetingId), onSuccess: () => { refresh(); navigate(`/projects/${projectId}/meetings`); }, onError: (e) => setError(apiErrorMessage(e)) });

  const m = meeting.data;
  const open = m && (m.status === 'scheduled' || m.status === 'live');
  // ?join=1 is set by "Start now" so the host lands straight on the join choices.
  useEffect(() => { if (params.has('join')) { params.delete('join'); setParams(params, { replace: true }); } }, [params, setParams]);

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setError('Copy is not available here. Select the link and copy it.'); }
  };

  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: 'Huddle', to: `/projects/${projectId}/meetings` }, { label: m?.title ?? 'Meeting' }]}
        title={m?.title ?? 'Meeting'}
        subtitle={m ? `${m.status === 'live' ? 'Live now' : m.status === 'scheduled' ? 'Not started' : 'Ended'} · code ${m.joinCode}` : undefined}
      />
      {meeting.isLoading && <p className="p-4 text-sm text-ink-500">Loading…</p>}
      {meeting.isError && <p className="p-4 text-xs text-danger" role="alert">{apiErrorMessage(meeting.error)} <Link className="underline" to={`/projects/${projectId}/meetings`}>Back to meetings</Link></p>}

      {m && open && (
        <JoinPanel
          title={m.title}
          joinLabel={m.isHost ? 'Start / join meeting' : 'Join meeting'}
          onJoin={async () => { try { return await joinMeeting(meetingId); } catch (e) { throw new Error(apiErrorMessage(e)); } }}
          onLeft={refresh}
          lobbyClassName="m-4 sm:m-6"
          headerExtra={() => m.isHost ? (
            <button type="button" className="btn-secondary !px-4 !py-2" disabled={end.isPending} onClick={() => { if (window.confirm(m.isStanding ? 'Clear the project room for everyone? Guest links will stop working. The room stays available.' : 'End this meeting for everyone? Guest links will stop working.')) end.mutate(); }}>{m.isStanding ? 'Clear the room' : 'End for everyone'}</button>
          ) : null}
        >
          <div>
            <h2 className="text-xl font-bold tracking-tight text-ink-100">{m.title}</h2>
            {m.description && <p className="text-sm text-ink-500">{m.description}</p>}
            <p className="text-xs text-ink-500">{m.scheduledFor ? `Scheduled for ${new Date(m.scheduledFor).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'Ready when you are.'}</p>
          </div>
        </JoinPanel>
      )}

      {m && !open && (
        <div className="p-4 sm:p-6 max-w-2xl space-y-4">
          <div className="panel p-4 space-y-2">
            <p className="text-sm text-ink-100">This meeting has {m.status === 'cancelled' ? 'been cancelled' : 'ended'}.</p>
            <p className="text-xs text-ink-500">{m.startedAt ? `Started ${new Date(m.startedAt).toLocaleString()}` : ''}{m.durationSeconds !== null ? ` · ${formatDuration(m.durationSeconds)}` : ''}</p>
          </div>
        </div>
      )}

      {m && (
        <div className="p-4 sm:p-6 max-w-2xl space-y-6">
          {error && <p className="text-xs text-danger" role="alert">{error}</p>}

          {m.isHost && open && (
            <section className="panel p-4 space-y-4" aria-label="Invite colleagues">
              <div>
                <h2 className="text-sm font-semibold text-ink-100">Invite colleagues</h2>
                <p className="text-xs text-ink-500">Choose people who already work on this project. They get a notification, and an email if they have email alerts on, with a link to this meeting.</p>
              </div>
              <label className="field-label" htmlFor="p-find">Find a person</label>
              <input id="p-find" className="field-input" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or email" />
              <ul className="max-h-56 overflow-y-auto space-y-2" aria-label="Project people">
                {(people.data ?? []).filter((p) => p.userId !== myId && `${p.firstName ?? ''} ${p.lastName ?? ''} ${p.email ?? ''}`.toLowerCase().includes(find.trim().toLowerCase())).map((p) => (
                  <li key={p.userId}>
                    <label className="flex items-center gap-2 px-4 py-2 text-xs text-ink-100 cursor-pointer">
                      <input type="checkbox" checked={pick.includes(p.userId)} onChange={(e) => setPick((cur) => (e.target.checked ? [...cur, p.userId] : cur.filter((x) => x !== p.userId)))} />
                      <span className="min-w-0 truncate">{`${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || p.email} <span className="text-ink-500">{p.role ? `· ${p.role.replace(/_/g, ' ')}` : ''}</span></span>
                    </label>
                  </li>
                ))}
                {people.isSuccess && people.data.length === 0 && <li className="text-xs text-ink-500">No other people found on this project.</li>}
              </ul>
              <button type="button" className="btn-primary !px-4 !py-2" disabled={pick.length === 0 || invitePeople.isPending} onClick={() => invitePeople.mutate()}>
                {pick.length > 0 ? `Notify ${pick.length} selected` : 'Notify selected'}
              </button>
              {sent && <p className="text-xs text-ink-500" role="status">{sent}</p>}
            </section>
          )}

          {m.isHost && open && (
            <section className="panel p-4 space-y-4" aria-label="Invite guests">
              <div>
                <h2 className="text-sm font-semibold text-ink-100">Invite a guest</h2>
                <p className="text-xs text-ink-500">A guest opens the link in any browser, types a name and joins. No account is needed. Teams or Zoom users join the same way, by link; this does not connect to their Teams or Zoom meetings.</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div><label className="field-label" htmlFor="g-label">Who is it for (optional)</label><input id="g-label" className="field-input" maxLength={200} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Client site engineer" /></div>
                <div>
                  <label className="field-label" htmlFor="g-hours">Link works for</label>
                  <Listbox id="g-hours" className="field-input" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                    <option value={2}>2 hours</option><option value={24}>1 day</option><option value={72}>3 days</option><option value={168}>7 days</option>
                  </Listbox>
                </div>
              </div>
              <button type="button" className="btn-secondary !px-4 !py-2" disabled={invite.isPending} onClick={() => invite.mutate()}>Create guest link</button>
              {fresh && (
                <div className="space-y-2" role="status">
                  <p className="text-xs text-ink-500">Copy it now. For safety the full link is shown only once.</p>
                  <input readOnly className="field-input" value={guestMeetingUrl(fresh.token)} onFocus={(e) => e.currentTarget.select()} aria-label="Guest link" />
                  <button type="button" className="btn-primary !px-4 !py-2" onClick={() => void copy(guestMeetingUrl(fresh.token))}>{copied ? 'Copied' : 'Copy link'}</button>
                </div>
              )}
              {m.invitations.length > 0 && (
                <ul className="space-y-2">
                  {m.invitations.map((i) => {
                    const state = i.revokedAt ? 'Turned off' : new Date(i.expiresAt) <= new Date() ? 'Expired' : 'Active';
                    return (
                      <li key={i.id} className="flex items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate text-ink-100">{i.label ?? 'Guest link'} <span className="text-ink-500">· {state} · {i.useCount} joined · until {new Date(i.expiresAt).toLocaleString()}</span></span>
                        {state === 'Active' && <button type="button" className="btn-secondary !px-4 !py-2" disabled={revoke.isPending} onClick={() => revoke.mutate(i.id)}>Turn off</button>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}

          <section className="space-y-2" aria-label="People">
            <h2 className="text-sm font-semibold text-ink-100">People</h2>
            {m.participants.length === 0 ? <p className="text-xs text-ink-500">Nobody has joined yet.</p> : (
              <ul className="space-y-2">
                {m.participants.map((p) => {
                  const inRoom = p.joinedAt && !p.leftAt && !p.removedAt;
                  return (
                    <li key={p.id} className="panel p-4 flex items-center justify-between gap-2 text-xs">
                      <span className="min-w-0 truncate text-ink-100">{p.displayName} <span className="text-ink-500">· {p.isHost ? 'Host' : p.kind === 'guest' ? 'Guest' : 'Member'}{p.removedAt ? ' · Removed' : inRoom ? ' · In the room' : p.leftAt ? ' · Left' : ''}</span></span>
                      {m.isHost && open && !p.isHost && !p.removedAt && <button type="button" className="btn-secondary !px-4 !py-2" disabled={remove.isPending} title={p.kind === 'guest' ? 'Disconnects this guest and turns off the link they used' : 'Disconnects this person'} onClick={() => remove.mutate(p.id)}>Remove</button>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
