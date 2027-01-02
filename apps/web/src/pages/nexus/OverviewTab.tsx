import { useQuery } from '@tanstack/react-query';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { StatTile } from '../../components/ui/StatTile';
import { nexus, nexusKeys } from '../../lib/api/nexus.api';
import { apiErrorMessage } from '../../lib/api/client';
import { useThemeColors } from '../../lib/hooks/use-theme-colors';
import { chartTooltipStyle } from '../../lib/chart-theme';
import BuildingSummary from './BuildingSummary';
import { fmtDate, moneyShort, Note, Section, Table } from './common';
import { Blank } from './brand';

export default function OverviewTab({ projectId }: { projectId: string }) {
  const c = useThemeColors();
  const overview = useQuery({ queryKey: nexusKeys.of(projectId, 'overview'), queryFn: () => nexus.overview(projectId) });
  // Rates and values are only returned to people who manage project records; others see the programme only.
  const cost = useQuery({ queryKey: nexusKeys.of(projectId, 'cost'), queryFn: () => nexus.cost(projectId), retry: false });
  const o = overview.data;
  if (overview.isError) return <Note>{apiErrorMessage(overview.error)}</Note>;
  if (!o) return <Blank>Loading…</Blank>;

  // One row per date: the planned curve's month ends and each revision's status date.
  const points = new Map<string, { date: string; planned?: number; actual?: number }>();
  for (const p of o.curve) points.set(p.date, { date: p.date, planned: p.planned });
  for (const a of o.actuals) points.set(a.date, { ...points.get(a.date), date: a.date, actual: a.actual });
  const curve = [...points.values()].sort((a, b) => a.date.localeCompare(b.date));
  const pct = (n: number | null) => (n === null ? '—' : `${n}%`);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 [&_.truncate]:whitespace-normal [&>*:last-child:nth-child(odd)]:col-span-2 sm:[&>*:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-3 lg:grid-cols-6">
        <StatTile size="compact" label="Planned progress" value={pct(o.plannedPercent)} />
        <StatTile size="compact" label="Actual progress" value={pct(o.actualPercent)} />
        <StatTile size="compact" label="Finish variance (days)" value={o.finishVarianceDays ?? '—'} tone={(o.finishVarianceDays ?? 0) > 0 ? 'danger' : undefined} />
        <StatTile size="compact" label="Critical activities" value={o.criticalCount} tone="warn" />
        <StatTile size="compact" label="Delayed activities" value={o.delayed.length} tone="danger" />
        <StatTile size="compact" label="Latest revision" value={o.latest ? `R${o.latest.revisionNo}` : '—'} />
      </div>
      {cost.data?.boq && (
        <div className="grid grid-cols-2 gap-2 [&_.truncate]:whitespace-normal [&>*:last-child:nth-child(odd)]:col-span-2 sm:[&>*:last-child:nth-child(odd)]:col-span-1 lg:grid-cols-4">
          <StatTile size="compact" label={`Contract BOQ (${cost.data.boq.currency})`} value={moneyShort(cost.data.totals.contractValue)} />
          <StatTile size="compact" label="Model quantities value" value={moneyShort(cost.data.totals.modelValue)} />
          <StatTile size="compact" label="Verified executed value" value={moneyShort(cost.data.totals.executedValue)} />
          <StatTile size="compact" label="Model cost variance" value={moneyShort(cost.data.totals.costVariance)} />
        </div>
      )}
      <BuildingSummary projectId={projectId} cost={cost.data} />
      <Section title="Programme">
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-4 text-sm">
          {([
            ['Contract start', fmtDate(o.contractStart)], ['Contract finish', fmtDate(o.contractFinish)],
            ['Approved baseline', o.baseline ? `R${o.baseline.revisionNo} · ${o.baseline.name}` : 'None approved'],
            ['Latest schedule', o.latest ? `R${o.latest.revisionNo} · status ${fmtDate(o.latest.dataDate)}` : 'None imported'],
            ['Baseline finish', fmtDate(o.baseline?.projectFinish)], ['Forecast finish', fmtDate(o.latest?.projectFinish)], ['Latest model', fmtDate(o.latestModelAt)],
          ] as const).map(([k, v]) => <div key={k}><dt className="text-xs text-ink-500">{k}</dt><dd className="font-semibold">{v}</dd></div>)}
        </dl>
      </Section>
      {curve.length > 0 && (
        <Section title="Planned and actual progress">
          {!o.baseline && <Note>No baseline is approved, so the planned line uses the latest revision's planned dates.</Note>}
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={curve}>
                <CartesianGrid stroke={c['base-700']} vertical={false} />
                <XAxis dataKey="date" tick={{ fill: c['ink-500'], fontSize: 12 }} />
                <YAxis domain={[0, 100]} unit="%" tick={{ fill: c['ink-500'], fontSize: 12 }} />
                <Tooltip contentStyle={chartTooltipStyle(c)} />
                <Legend />
                <Line name="Planned" dataKey="planned" stroke={c['ink-500']} dot={false} connectNulls />
                <Line name="Actual" dataKey="actual" stroke={c.ok} strokeWidth={2} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Section>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Delayed activities">
          {o.delayed.length === 0 ? <Note>None.</Note> : (
            <Table head={['Activity ID', 'Description', 'Days late', 'Model elements']}>
              {o.delayed.slice(0, 15).map((a) => <tr key={a.code}><td>{a.code}</td><td>{a.name}</td><td className="text-danger">{a.daysLate}</td><td>{a.linkedElements}</td></tr>)}
            </Table>
          )}
        </Section>
        <Section title="Key milestones">
          {o.milestones.length === 0 ? <Note>None.</Note> : (
            <Table head={['Activity ID', 'Milestone', 'Date', '']}>
              {o.milestones.map((m) => <tr key={m.code}><td>{m.code}</td><td>{m.name}</td><td>{fmtDate(m.date)}</td><td className={m.done ? 'text-ok' : 'text-ink-500'}>{m.done ? 'Achieved' : 'Forecast'}</td></tr>)}
            </Table>
          )}
        </Section>
      </div>
    </div>
  );
}
