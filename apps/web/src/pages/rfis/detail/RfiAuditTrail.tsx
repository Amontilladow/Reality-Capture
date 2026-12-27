import { useQuery } from '@tanstack/react-query';
import { getProjectActivity } from '../../../lib/api/audit.api';
import { formatDateTime } from '../../../lib/constants/issue-constants';
import { MobileFold } from '../../../components/ui/MobileFold';
import { auditKeys } from '../../../lib/query-keys';

/** This RFI's audit events, filtered client-side from the project feed. */
export function RfiAuditTrail({ projectId, rfiId }: { projectId: string; rfiId: string }) {
  // No per-resource audit endpoint exists. perPage is well above the
  // project-activity widget's 10 so a long RFI history isn't truncated.
  const auditQuery = useQuery({
    queryKey: auditKeys.rfiDetail(projectId),
    queryFn: () => getProjectActivity(projectId, 200),
  });
  const rfiAudit = (auditQuery.data ?? []).filter((a) => a.resourceType === 'rfi' && a.resourceId === rfiId);

  return (
    <MobileFold title="Audit trail" summary={rfiAudit.length === 0 ? 'No events yet' : `${rfiAudit.length} events`}>
    <section className="panel tick-frame p-6 space-y-2">
      <div className="field-label">Audit trail</div>
      {rfiAudit.length === 0 && <p className="text-sm text-ink-500">No audit events recorded for this RFI yet.</p>}
      <div className="space-y-2">
        {rfiAudit.map((a) => (
          <div key={a.id} className="flex items-center gap-2 text-xs text-ink-500">
            <span className="font-mono text-ink-300">{a.action}</span>
            <span>{a.userName ?? 'System'}</span>
            <span className="ml-auto">{formatDateTime(a.occurredAt)}</span>
          </div>
        ))}
      </div>
    </section>
    </MobileFold>
  );
}
