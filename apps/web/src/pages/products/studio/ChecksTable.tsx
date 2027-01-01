import { StatusBadge } from '../../../components/ui/Badge';
import type { StatusTone } from '../../../lib/status-tone';
import type { Check, Status } from '../../../lib/forma/types';

const TONE: Record<string, StatusTone> = { FAIL: 'danger', REVIEW: 'warning', PASS: 'success', NOT: 'neutral' };
export const toneOf = (status: string): StatusTone => TONE[status.split(' ')[0]] ?? 'neutral';

export function ChecksTable({ checks }: { checks: Check[] }) {
  return (
    <div className="fm-scroll"><table className="fm-table"><thead><tr><th>Check</th><th>Result</th><th>Ratio</th><th>Detail</th></tr></thead><tbody>
      {checks.map((c, i) => <tr key={i}><td>{c.name}</td><td><StatusBadge tone={toneOf(c.status)} label={c.status} /></td><td className="tabular-nums">{c.ratio?.toFixed(2)}</td><td className="text-ink-500">{c.detail}</td></tr>)}
    </tbody></table></div>
  );
}

const RANK: Record<Status, number> = { FAIL: 0, REVIEW: 1, 'NOT CHECKED': 2, PASS: 3 };

/** Failures first, then the highest utilisation. */
export const byUrgency = (checks: Check[]) => [...checks].sort((a, b) => Number(b.status === 'FAIL') - Number(a.status === 'FAIL') || (b.ratio ?? -1) - (a.ratio ?? -1) || RANK[a.status] - RANK[b.status]);

/** One line per check with its utilisation as a bar. */
export function Utilisation({ checks, detail = false }: { checks: Check[]; detail?: boolean }) {
  return (
    <ul className="divide-y divide-base-600/60">
      {checks.map((c, i) => (
        <li key={i} className="py-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-ink-100 min-w-0">{c.name}</span>
            <span className="flex items-center gap-2 shrink-0">
              {c.ratio !== undefined && <span className="text-xs tabular-nums text-ink-300">{Math.round(c.ratio * 100)}%</span>}
              <StatusBadge tone={toneOf(c.status)} label={c.status} />
            </span>
          </div>
          {c.ratio !== undefined && (
            <div className="mt-2 h-1.5 rounded-full bg-base-700 overflow-hidden" aria-hidden="true">
              <div className={`h-full rounded-full ${c.status === 'FAIL' || c.ratio > 1 ? 'bg-danger' : c.status === 'PASS' ? 'bg-ok' : 'bg-warn'}`} style={{ width: `${Math.min(100, Math.max(0, c.ratio * 100))}%` }} />
            </div>
          )}
          {detail && <p className="text-xs text-ink-500 mt-2">{c.detail}</p>}
        </li>
      ))}
    </ul>
  );
}
