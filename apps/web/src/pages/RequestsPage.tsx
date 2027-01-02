import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { TabPanel, Tabs } from '../components/ui/Tabs';
import { StatusBadge } from '../components/ui/Badge';
import { useAuthStore } from '../store/auth.store';
import { getRequestInbox, getRequestMeta, listAllRequests, listMyRequests, requestRef, STATUS_LABEL, STATUS_TONE, type RequestSummary, type RequestType } from '../lib/api/requests.api';
import { RequestForm } from '../components/requests/RequestForm';
import { RequestDetailModal } from '../components/requests/RequestDetailModal';
import { RequestsSettings } from '../components/requests/RequestsSettings';
import { requestKeys } from '../lib/query-keys';

type Tab = 'new' | 'mine' | 'inbox' | 'all' | 'settings';
const fmt = (s: string) => new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

const TEAM_LABEL: Record<string, string> = { civil: 'Civil Team', mep: 'MEP Team' };

function summaryLine(r: RequestSummary): string {
  if (r.typeKind === 'leave') return `${r.data.leaveType ?? ''} leave · ${r.data.from ?? ''} to ${r.data.to ?? ''} · ${r.data.totalDays ?? '?'} days`;
  if (r.typeKind === 'it') return `${r.data.team ? `${TEAM_LABEL[r.data.team] ?? r.data.team} · ` : ''}${(r.data.items ?? []).length} item(s)${r.data.reason ? ` · ${r.data.reason}` : ''}`;
  return r.data.employee?.name ?? '';
}

export default function RequestsPage() {
  const user = useAuthStore((s) => s.user);
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>('new');
  const [formType, setFormType] = useState<RequestType | null>(null);
  const openId = params.get('id');
  const meta = useQuery({ queryKey: requestKeys.meta(), queryFn: getRequestMeta });
  const [team, setTeam] = useState('');
  const mine = useQuery({ queryKey: requestKeys.mine(team), queryFn: () => listMyRequests(team || undefined) });
  const inbox = useQuery({ queryKey: requestKeys.inbox(team), queryFn: () => getRequestInbox(team || undefined), refetchInterval: 60_000 });

  const isAdmin = user?.companyRole === 'company_admin' || user?.companyRole === 'super_admin';
  const all = useQuery({ queryKey: requestKeys.everything(team), queryFn: () => listAllRequests(team || undefined), enabled: isAdmin && tab === 'all' });

  useEffect(() => { if (openId) setTab((t) => (t === 'new' ? 'mine' : t)); }, [openId]);

  const tabs = useMemo(() => [
    { key: 'new', label: 'New request' },
    { key: 'mine', label: 'My requests' },
    { key: 'inbox', label: 'Approvals', badge: inbox.data?.length || undefined },
    ...(isAdmin ? [{ key: 'all', label: 'All requests' }] : []),
    { key: 'settings', label: 'Settings' },
  ], [inbox.data, isAdmin]);

  const list = (rows: RequestSummary[] | undefined, showRequester: boolean) => (
    <ul className="divide-y divide-base-600 border border-base-600 rounded-lg">
      {(rows ?? []).length === 0 && <li className="p-4 text-sm text-ink-500">Nothing here yet.</li>}
      {(rows ?? []).map((r) => (
        <li key={`${r.id}-${r.stepId ?? ''}`}>
          <button type="button" onClick={() => setParams({ id: r.id })} className="w-full text-left p-4 flex flex-wrap items-center gap-4 hover:bg-base-700">
            <span className="font-mono text-xs text-ink-500">{requestRef(r)}</span>
            <span className="font-medium text-ink-100">{r.typeName}</span>
            <span className="text-sm text-ink-300" data-testid="requester-name">{r.requesterFirstName} {r.requesterLastName}</span>
            <span className="text-sm text-ink-500 flex-1 min-w-[12rem]">{summaryLine(r)}</span>
            {r.stepLabel && <span className="text-xs text-ink-300">Waiting for you: {r.stepLabel}</span>}
            {!showRequester && r.status === 'pending' && r.waitingFor && <span className="text-xs text-ink-300">Waiting for {r.waitingFor}</span>}
            <StatusBadge tone={STATUS_TONE[r.status]} label={STATUS_LABEL[r.status]} />
            <span className="text-xs text-ink-500">{fmt(r.submittedAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <PageHeader eyebrow="Company" title="Requests" subtitle="Leave, IT equipment and software, and other company requests" />
      <div className="p-4 sm:p-6 space-y-4">
        <Tabs items={tabs} active={tab} onChange={(k) => setTab(k as Tab)} />
        <TabPanel tabKey={tab} active={tab}><div className="space-y-4">
        {tab === 'new' && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {(meta.data?.types ?? []).filter((t) => t.isActive).map((t) => (
              <button key={t.id} type="button" onClick={() => setFormType(t)} className="text-left border border-base-600 rounded-lg p-4 hover:bg-base-700">
                <div className="font-medium text-ink-100">{t.name}</div>
                <div className="text-xs text-ink-500 mt-2">{t.chain.map((c) => c.label).join(' → ')}</div>
              </button>
            ))}
            {meta.isLoading && <p className="text-sm text-ink-500">Loading…</p>}
          </div>
        )}
        {(tab === 'mine' || tab === 'inbox' || tab === 'all') && (
          <div className="chip-row items-center" role="group" aria-label="Filter by team">
            <span className="text-sm text-ink-500">Team:</span>
            {[['', 'All'], ['civil', 'Civil'], ['mep', 'MEP']].map(([k, l]) => (
              <button key={k} type="button" aria-pressed={team === k} onClick={() => setTeam(k)} className={`px-4 py-2 rounded-full border text-sm ${team === k ? 'border-blueprint bg-blueprint/10 text-ink-100' : 'border-base-600 text-ink-300 hover:bg-base-700'}`}>{l}</button>
            ))}
          </div>
        )}
        {tab === 'mine' && list(mine.data, false)}
        {tab === 'inbox' && list(inbox.data, true)}
        {tab === 'all' && list(all.data, false)}
        {tab === 'settings' && <RequestsSettings isAdmin={isAdmin} />}
        </div></TabPanel>
      </div>
      {formType && meta.data && (
        <RequestForm type={formType} meta={meta.data} onClose={() => setFormType(null)} onCreated={(id) => { setFormType(null); setTab('mine'); setParams({ id }); }} />
      )}
      {openId && <RequestDetailModal id={openId} onClose={() => setParams({})} />}
    </>
  );
}
