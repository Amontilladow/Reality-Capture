import type { Check, Status } from '../../../lib/forma/types';

export const Summary = ({ overall, checks }: { overall: string; checks: Check[] }) => (
  <>
    <span className={`fm-status fm-status-${overall === 'FAIL' ? 'FAIL' : 'REVIEW'}`}>{overall}</span>
    {(['FAIL', 'REVIEW', 'PASS', 'NOT CHECKED'] as Status[]).map((s) => <span key={s} className="fm-muted text-sm">{s} {checks.filter((c) => c.status === s).length}</span>)}
  </>
);

export function ChecksTable({ checks }: { checks: Check[] }) {
  return (
    <div className="fm-scroll"><table className="fm-table"><thead><tr><th>Check</th><th>Result</th><th>Ratio</th><th>Detail</th></tr></thead><tbody>
      {checks.map((c, i) => <tr key={i}><td>{c.name}</td><td><span className={`fm-status fm-status-${c.status.split(' ')[0]}`}>{c.status}</span></td><td className="fm-mono">{c.ratio?.toFixed(2)}</td><td className="fm-muted">{c.detail}</td></tr>)}
    </tbody></table></div>
  );
}
