// One row per building, the furthest behind first.
import { useQuery } from '@tanstack/react-query';
import type { NexusCostSummary } from '@engineeringos/types';
import { nexus, nexusKeys } from '../../lib/api/nexus.api';
import { moneyShort, Note, Section, Table } from './common';

export default function BuildingSummary({ projectId, cost }: { projectId: string; cost: NexusCostSummary | undefined }) {
  const rows = useQuery({ queryKey: nexusKeys.of(projectId, 'buildings'), queryFn: () => nexus.buildingProgress(projectId), retry: false });
  // A project without buildings has nothing to compare.
  if (!rows.data?.some((r) => r.buildingId)) return null;
  const money = cost?.boq;
  return (
    <Section title="Progress by building">
      <Table head={['Building', 'Models', 'Linked elements', 'Planned to date', 'Marked on site', 'Difference', ...(money ? [`Earned value (${money.currency})`] : [])]}>
        {rows.data.map((r) => {
          const gap = r.plannedPct === null ? null : r.actualPct! - r.plannedPct;
          return (
            <tr key={r.buildingId ?? 'none'}>
              <td>{r.name}</td><td>{r.seriesIds.length}</td><td>{r.elements}</td>
              <td>{r.plannedPct === null ? '—' : `${r.plannedPct}%`}</td><td>{r.actualPct === null ? '—' : `${r.actualPct}%`}</td>
              <td className={gap !== null && gap < 0 ? 'text-warn' : ''}>{gap === null ? '—' : `${gap > 0 ? '+' : ''}${gap}%`}</td>
              {money && <td>{moneyShort(r.seriesIds.reduce((n, s) => n + (cost.stageValueBySeries[s] ?? 0), 0))}</td>}
            </tr>
          );
        })}
      </Table>
      <Note>Covers the elements linked to activities. "Marked on site" counts stage marks only, not progress typed into the programme. Earned value counts verified marks.</Note>
    </Section>
  );
}
