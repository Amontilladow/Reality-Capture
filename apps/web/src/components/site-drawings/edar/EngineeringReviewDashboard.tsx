import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { canReviewEdarByRole } from '@engineeringos/types';
import { useAuthStore } from '../../../store/auth.store';
import { EdarSettingsModal } from './EdarSettingsModal';
import type { EdarRegisterFilter } from '@engineeringos/types';
import { getEdarDashboard } from '../../../lib/api/edar.api';
import { edarKeys } from '../../../lib/query-keys';
import { SectionHeader } from '../../ui/SectionHeader';
import { slaText } from './edarDisplay';

// The Engineering Review dashboard at the top of the Site Drawings register: what waits for M4 Engineering, what is
// late against the 24-hour SLA, open actions by discipline, and what is released. Each figure filters the register.
export function EngineeringReviewDashboard({ projectId, active, onFilter, onOpenDrawing }: {
  projectId: string; active?: EdarRegisterFilter; onFilter: (f: EdarRegisterFilter | undefined) => void; onOpenDrawing: (id: string) => void;
}) {
  const q = useQuery({ queryKey: edarKeys.dashboard(projectId), queryFn: () => getEdarDashboard(projectId), refetchInterval: 60_000 });
  const role = useAuthStore((st) => st.user?.companyRole);
  const canConfigure = role === 'company_admin' || canReviewEdarByRole(role);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const d = q.data;
  if (!d) return null;
  const tiles: { key: EdarRegisterFilter; label: string; value: number; tone: string }[] = [
    { key: 'pending', label: 'Pending review', value: d.pendingReview + d.underReview, tone: 'text-warn' },
    { key: 'overdue', label: 'Overdue (24 h)', value: d.overdue, tone: d.overdue > 0 ? 'text-danger' : 'text-ink-100' },
    { key: 'rectification', label: 'Under rectification', value: d.underRectification, tone: 'text-warn' },
    { key: 'verification', label: 'Pending verification', value: d.pendingVerification, tone: 'text-ink-100' },
    { key: 'on_hold', label: 'On hold', value: d.onHold, tone: d.onHold > 0 ? 'text-danger' : 'text-ink-100' },
    { key: 'released', label: 'Released for construction', value: d.released, tone: 'text-ok' },
  ];
  const maxDisc = Math.max(1, ...d.byDiscipline.map((x) => x.openActions));
  return (
    <section className="space-y-2" aria-label="Engineering review">
      <div className="flex items-center justify-between gap-2">
        <SectionHeader title="M4 Engineering review" tone="teal" />
        {canConfigure && <button type="button" className="btn-ghost !px-2 !py-2 text-xs" onClick={() => setSettingsOpen(true)}>Review settings</button>}
      </div>
      {settingsOpen && <EdarSettingsModal open onClose={() => setSettingsOpen(false)} projectId={projectId} />}
      <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
        {tiles.map((t) => (
          <button key={t.key} type="button" onClick={() => onFilter(active === t.key ? undefined : t.key)} aria-pressed={active === t.key}
            className={`panel tick-frame p-2 md:p-4 text-left transition ${active === t.key ? 'ring-2 ring-blueprint' : 'hover:bg-ink-100/5'}`}>
            <span className={`block text-lg md:text-2xl font-bold tabular-nums ${t.tone}`}>{t.value}</span>
            <span className="block text-xs text-ink-500 leading-tight">{t.label}</span>
          </button>
        ))}
      </div>
      <div className="grid md:grid-cols-3 gap-2">
        <div className="panel p-4 space-y-2">
          <p className="text-xs font-semibold text-ink-300">Open actions by discipline ({d.openActions} to assign or rectify)</p>
          {d.byDiscipline.length === 0 && <p className="text-xs text-ink-500">No open engineering actions.</p>}
          {d.byDiscipline.slice(0, 6).map((x) => (
            <div key={x.discipline} className="flex items-center gap-2 text-xs">
              <span className="w-28 truncate text-ink-300">{x.discipline}</span>
              <span className="flex-1 h-2 rounded bg-base-700 overflow-hidden"><span className="block h-full bg-warn" style={{ width: `${(x.openActions / maxDisc) * 100}%` }} /></span>
              <span className="tabular-nums text-ink-100 w-6 text-right">{x.openActions}</span>
            </div>
          ))}
        </div>
        <div className="panel p-4 space-y-2">
          <p className="text-xs font-semibold text-ink-300">Overdue initial assessments</p>
          {d.overdueItems.length === 0 && <p className="text-xs text-ink-500">Nothing past the 24-hour SLA.</p>}
          {d.overdueItems.slice(0, 5).map((x) => (
            <button key={x.drawingId} type="button" onClick={() => onOpenDrawing(x.drawingId)} className="w-full text-left text-xs flex justify-between gap-2 hover:text-ink-100">
              <span className="font-mono truncate">{x.drawingNumber} Rev {x.revisionNumber}</span>
              <span className="text-danger whitespace-nowrap">{slaText(x.slaDueAt)?.text}</span>
            </button>
          ))}
        </div>
        <div className="panel p-4 space-y-2">
          <p className="text-xs font-semibold text-ink-300">My assigned actions</p>
          {d.myActions.length === 0 && <p className="text-xs text-ink-500">Nothing assigned to you.</p>}
          {d.myActions.slice(0, 5).map((x) => (
            <button key={x.applicabilityId} type="button" onClick={() => onOpenDrawing(x.drawingId)} className="w-full text-left text-xs flex justify-between gap-2 hover:text-ink-100">
              <span className="font-mono truncate">{x.commentRef} · {x.drawingNumber}</span>
              <span className="text-ink-500 whitespace-nowrap">{x.dueDate ? `Due ${x.dueDate}` : ''}</span>
            </button>
          ))}
        </div>
      </div>
      {d.notSubmitted > 0 && (
        <p className="text-xs text-ink-500">{d.notSubmitted} drawing(s) are waiting for review without a Document Controller submission (existing uploads included). Select them and use Submit for engineering review, or a reviewer can review them directly.</p>
      )}
    </section>
  );
}
