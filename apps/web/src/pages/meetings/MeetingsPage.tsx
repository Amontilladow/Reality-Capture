import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { apiErrorMessage } from '../../lib/api/client';
import { createMeeting, findMeetingByCode, formatDuration, getMeetingsStatus, listMeetings, openProjectRoom, type Meeting } from '../../lib/api/meetings.api';
import { meetingKeys } from '../../lib/query-keys';

// Huddle: the project's meeting space. Start or schedule a meeting, join one by code, and see
// what is live, coming up and finished. The list only ever holds meetings of projects the signed-in person can open.
const STATUS_LABEL: Record<Meeting['status'], string> = { scheduled: 'Scheduled', live: 'Live now', ended: 'Ended', cancelled: 'Cancelled' };

function when(m: Meeting): string {
  const d = m.startedAt ?? m.scheduledFor ?? m.createdAt;
  return new Date(d).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

function MeetingRow({ m, projectId }: { m: Meeting; projectId: string }) {
  return (
    <Link to={`/projects/${projectId}/meetings/${m.id}`} className="panel p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between hover:border-base-500">
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink-100 truncate">{m.title}</div>
        <div className="text-xs text-ink-500 truncate">{when(m)}{m.hostName ? ` · Host ${m.hostName}` : ''}{m.status === 'ended' && m.durationSeconds !== null ? ` · ${formatDuration(m.durationSeconds)}` : ''}</div>
      </div>
      <div className="flex items-center gap-2 text-xs shrink-0">
        {m.status === 'live' && m.liveCount > 0 && <span className="text-ink-500">{m.liveCount} in the room</span>}
        {m.status === 'ended' && <span className="text-ink-500">{m.participantCount} joined</span>}
        <span className={`badge ${m.status === 'live' ? 'bg-signal text-on-signal' : 'bg-base-700 text-ink-300'}`}>{STATUS_LABEL[m.status]}</span>
      </div>
    </Link>
  );
}

function Section({ title, items, projectId, empty }: { title: string; items: Meeting[]; projectId: string; empty: string }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <h2 className="text-sm font-semibold text-ink-100">{title}</h2>
      {items.length === 0 ? <p className="text-xs text-ink-500">{empty}</p> : <div className="space-y-2">{items.map((m) => <MeetingRow key={m.id} m={m} projectId={projectId} />)}</div>}
    </section>
  );
}

export default function MeetingsPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  const room = useMutation({
    mutationFn: () => openProjectRoom(projectId),
    onSuccess: (m) => { void qc.invalidateQueries({ queryKey: meetingKeys.list(projectId) }); navigate(`/projects/${projectId}/meetings/${m.id}?join=1`); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  const status = useQuery({ queryKey: ['meetings-status'], queryFn: getMeetingsStatus, retry: false });
  const meetings = useQuery({ queryKey: meetingKeys.list(projectId), queryFn: () => listMeetings({ projectId }), enabled: Boolean(projectId), refetchInterval: 15_000 });

  const create = useMutation({
    mutationFn: (startNow: boolean) => createMeeting({
      projectId,
      title: title.trim() || 'Project meeting',
      scheduledFor: !startNow && scheduledFor ? new Date(scheduledFor).toISOString() : undefined,
    }),
    onSuccess: (m, startNow) => {
      void qc.invalidateQueries({ queryKey: meetingKeys.list(projectId) });
      setTitle(''); setScheduledFor(''); setError('');
      if (startNow) navigate(`/projects/${projectId}/meetings/${m.id}?join=1`);
    },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  const byCode = useMutation({
    mutationFn: () => findMeetingByCode(code),
    onSuccess: (r) => { setError(''); navigate(`/projects/${projectId}/meetings/${r.meetingId}`); },
    onError: (e) => setError(apiErrorMessage(e)),
  });

  const groups = useMemo(() => {
    const all = (meetings.data ?? []).filter((m) => !m.isStanding);
    // A scheduled meeting whose day has passed without starting is past,
    // not upcoming (user test 19 Dec 2026: a 17 Dec meeting under Upcoming).
    const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
    const missed = (m: (typeof all)[number]) => m.status === 'scheduled' && Boolean(m.scheduledFor) && new Date(m.scheduledFor!).getTime() < startOfToday.getTime();
    const upcoming = all.filter((m) => m.status === 'scheduled' && !missed(m)).sort((a, b) => new Date(a.scheduledFor ?? a.createdAt).getTime() - new Date(b.scheduledFor ?? b.createdAt).getTime());
    return { live: all.filter((m) => m.status === 'live'), upcoming, past: all.filter((m) => m.status === 'ended' || m.status === 'cancelled' || missed(m)) };
  }, [meetings.data]);

  const roomLive = (meetings.data ?? []).find((m) => m.isStanding)?.liveCount ?? 0;
  const off = status.data && !status.data.configured;

  return (
    <div>
      <PageHeader title="Huddle" subtitle="Video meetings for this project, with guests who need no account" />
      <div className="p-4 sm:p-6 space-y-6 max-w-4xl">
        {off && (
          <div className="panel p-4 text-sm text-warn" role="status">
            Video meetings are not switched on for this deployment yet. An administrator needs to connect the video server first. You can still prepare meetings below.
          </div>
        )}

        <section className="panel p-4 space-y-4" aria-label="Project room">
          <div>
            <h2 className="text-sm font-semibold text-ink-100">Project room</h2>
            <p className="text-xs text-ink-500">One standing room for this project team. Open it any time, with no need to set up a meeting first. {roomLive > 0 ? `${roomLive} in the room now.` : 'Nobody is in it now.'}</p>
          </div>
          <button type="button" className="btn-primary !px-4 !py-2" disabled={room.isPending || Boolean(off)} onClick={() => room.mutate()}>Open project room</button>
        </section>

        <div className="grid gap-4 md:grid-cols-2">
          <form className="panel p-4 space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(true); }}>
            <h2 className="text-sm font-semibold text-ink-100">Start a meeting</h2>
            <div>
              <label className="field-label" htmlFor="m-title">Title</label>
              <input id="m-title" className="field-input" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Weekly coordination" />
            </div>
            <div>
              <label className="field-label" htmlFor="m-when">Schedule for later (optional)</label>
              <input id="m-when" type="datetime-local" className="field-input" value={scheduledFor} onChange={(e) => setScheduledFor(e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn-primary !px-4 !py-2" disabled={create.isPending || Boolean(off)}>Start now</button>
              <button type="button" className="btn-secondary !px-4 !py-2" disabled={create.isPending || !scheduledFor} onClick={() => create.mutate(false)}>Schedule</button>
            </div>
          </form>

          <form className="panel p-4 space-y-4" onSubmit={(e) => { e.preventDefault(); if (code.trim()) byCode.mutate(); }}>
            <h2 className="text-sm font-semibold text-ink-100">Join with a code</h2>
            <div>
              <label className="field-label" htmlFor="m-code">Meeting code</label>
              <input id="m-code" className="field-input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="abc-defg-hjk" autoComplete="off" />
            </div>
            <button type="submit" className="btn-secondary !px-4 !py-2" disabled={byCode.isPending || !code.trim()}>Find meeting</button>
            <p className="text-xs text-ink-500">Codes work only for meetings in projects you can open. To invite someone from outside, open a meeting and create a guest link.</p>
          </form>
        </div>

        {error && <p className="text-xs text-danger" role="alert">{error}</p>}
        {meetings.isLoading && <p className="text-sm text-ink-500">Loading meetings…</p>}
        {meetings.isError && <p className="text-xs text-danger" role="alert">{apiErrorMessage(meetings.error)}</p>}

        {meetings.data && (
          <>
            <Section title="Live now" items={groups.live} projectId={projectId} empty="No meeting is running." />
            <Section title="Upcoming" items={groups.upcoming} projectId={projectId} empty="Nothing scheduled." />
            <Section title="History" items={groups.past} projectId={projectId} empty="Finished meetings of this project appear here." />
          </>
        )}
      </div>
    </div>
  );
}
