import { useState } from 'react';
import { Link } from 'react-router-dom';
import { INCIDENT_TYPE_LABELS, RISK_BANDS } from '@engineeringos/types';
import type { AmnexDashboard } from '../../lib/api/amnex.api';
import { Input, SelectField } from '../../components/ui/Field';
import { StatTile } from '../../components/ui/StatTile';
import { Note, Section, useRecords, words, type TabProps } from './common';

const monthOf = (offset: number) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + offset); return d.toISOString().slice(0, 7); };
const PERIODS = { '3': 'Last 3 months', '6': 'Last 6 months', '12': 'Last 12 months', ytd: 'Year to date', month: 'This month', custom: 'Custom' } as const;
type Period = keyof typeof PERIODS;

function range(period: Period, from: string, to: string) {
  if (period === 'custom') return { from: from || undefined, to: to || undefined };
  const start = period === 'ytd' ? `${monthOf(0).slice(0, 4)}-01` : period === 'month' ? monthOf(0) : monthOf(1 - Number(period));
  return { from: start, to: monthOf(0) };
}

/** A bar per row, with its number written out: readable without colour. */
function Bars({ rows }: { rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.some((r) => r.value)) return <Note>Nothing in this period.</Note>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[8rem_1fr_2rem] items-center gap-2 text-xs">
          <span className="text-ink-500 truncate">{r.label}</span>
          <span className="h-2 rounded-full bg-ink-100/10"><span className="block h-2 rounded-full bg-blueprint" style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="tabular-nums text-right">{r.value}</span>
        </li>
      ))}
    </ul>
  );
}

const NOT_YET = [
  ['Permits to work', 'Release 2'], ['Toolbox talk attendance', 'Release 2'], ['Training expiry', 'Release 2'],
  ['PPE compliance', 'Release 3'], ['Equipment certificates', 'Release 3'],
];

export default function OverviewTab({ projectId, options }: TabProps) {
  const [period, setPeriod] = useState<Period>('12');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [filters, setFilters] = useState({ contractorId: '', buildingId: '', levelId: '', locationId: '', area: '' });
  const params = Object.fromEntries(Object.entries({ ...range(period, custom.from, custom.to), ...filters }).filter(([, v]) => v));
  const q = useRecords<AmnexDashboard>(projectId, '/dashboard', params);
  const d = q.data;
  const set = (patch: Partial<typeof filters>) => setFilters((f) => ({ ...f, ...patch }));
  const unique = (key: 'buildingId' | 'levelId', part: number) =>
    [...new Map(options.locations.map((l) => [l[key], l.label.split(' · ').slice(0, part).join(' · ')])).entries()];
  const levels = unique('levelId', 2).filter(([id]) => !filters.buildingId || options.locations.some((l) => l.levelId === id && l.buildingId === filters.buildingId));
  const to = (tab: string) => `/projects/${projectId}/amnex/${tab}`;

  return (
    <div className="space-y-4">
      <div className="panel p-4 grid grid-cols-2 gap-4 lg:grid-cols-3 2xl:grid-cols-6">
        <SelectField label="Period" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
          {Object.entries(PERIODS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </SelectField>
        {period === 'custom' && <Input label="From" type="month" value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />}
        {period === 'custom' && <Input label="To" type="month" value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />}
        <SelectField label="Contractor" value={filters.contractorId} onChange={(e) => set({ contractorId: e.target.value })}>
          <option value="">All</option>
          {options.contractors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </SelectField>
        <SelectField label="Building" value={filters.buildingId} onChange={(e) => set({ buildingId: e.target.value, levelId: '', locationId: '' })}>
          <option value="">All</option>
          {unique('buildingId', 1).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </SelectField>
        <SelectField label="Floor" value={filters.levelId} onChange={(e) => set({ levelId: e.target.value, locationId: '' })}>
          <option value="">All</option>
          {levels.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </SelectField>
        <SelectField label="Location" value={filters.locationId} onChange={(e) => set({ locationId: e.target.value })}>
          <option value="">All</option>
          {options.locations.filter((l) => !filters.levelId || l.levelId === filters.levelId).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </SelectField>
        <Input label="Work area or zone" value={filters.area} onChange={(e) => set({ area: e.target.value })} />
      </div>
      {q.isError && <p role="alert" className="text-sm text-danger">Could not load the figures.</p>}
      {!d && !q.isError && <Note>Loading…</Note>}
      {d && (
        <>
          <div className="stat-grid">
            <StatTile label="Incidents" value={d.incidents.total} />
            <StatTile label="Near misses" value={d.incidents.nearMisses} />
            <StatTile label="Lost-time injuries" value={d.incidents.lostTime} tone="danger" />
            <StatTile label="Days since last LTI" value={d.daysSinceLostTime ?? 'None'} />
            <StatTile label="TRIR" value={d.trir.value ?? 'N/A'} />
            <StatTile label="LTIFR" value={d.ltifr.value ?? 'N/A'} />
            <StatTile label="Open hazards" value={d.hazards.open} />
            <StatTile label="High-risk open" value={d.hazards.highRisk} tone="danger" />
            <StatTile label="Open actions" value={d.actions.open} />
            <StatTile label="Overdue actions" value={d.actions.overdue} tone="danger" />
            <StatTile label="Inspection pass rate" value={d.inspections.passRate ?? 'No checks'} suffix={d.inspections.passRate === null ? undefined : '%'} />
          </div>
          {(d.trir.unavailable || d.ltifr.unavailable) && (
            <Note>TRIR and LTIFR: {d.trir.unavailable ?? d.ltifr.unavailable} {options.access.manage && <Link className="text-blueprint underline" to={to('setup')}>Enter man-hours</Link>}</Note>
          )}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Section title="Leading indicators">
              <Bars rows={[
                { label: 'Observations', value: d.hazards.observations }, { label: 'Inspections', value: d.inspections.submitted + d.inspections.approved },
                { label: 'Near misses', value: d.incidents.nearMisses }, { label: 'Actions closed', value: d.actions.closedInPeriod },
                { label: 'Closed on time', value: d.actions.closedOnTime },
              ]} />
              <Note>{d.inspections.drafts} inspection(s) not yet submitted · {d.actions.pendingVerification} action(s) to verify</Note>
            </Section>
            <Section title="Lagging indicators">
              <Bars rows={d.byType.map((r) => ({ label: INCIDENT_TYPE_LABELS[r.type], value: r.count }))} />
              <Note>{d.incidents.recordable} recordable · {d.incidents.environmental} environmental · {d.incidents.lostDays} days lost</Note>
            </Section>
            <Section title="Incidents by severity"><Bars rows={d.bySeverity.map((r) => ({ label: `Severity ${r.severity}`, value: r.count }))} /></Section>
            <Section title="Open hazards by risk"><Bars rows={[...RISK_BANDS].reverse().map((b) => ({ label: words(b), value: d.hazards.byBand[b] }))} /></Section>
            <Section title="Action ageing"><Bars rows={d.actions.ageing.map((a) => ({ label: a.bucket, value: a.count }))} /></Section>
            <Section title="Monthly trend">
              <div tabIndex={0} className="overflow-x-auto">
                <table className="w-full text-sm tabular-nums">
                  <thead><tr className="text-xs text-ink-500">{['Month', 'Incidents', 'Near misses', 'Observations', 'Inspections'].map((h) => <th key={h} scope="col" className="px-2 py-2 text-left font-semibold">{h}</th>)}</tr></thead>
                  <tbody>{d.trend.map((t) => (
                    <tr key={t.month} className="border-t border-base-600/60">
                      <th scope="row" className="px-2 py-2 text-left font-normal">{t.month}</th>
                      <td className="px-2">{t.incidents}</td><td className="px-2">{t.nearMisses}</td><td className="px-2">{t.observations}</td><td className="px-2">{t.inspections}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </Section>
          </div>
          <Section title="Contractors">
            {!d.contractors.length && <Note>No records against a contractor yet.</Note>}
            <ul className="divide-y divide-base-600/60 text-sm">
              {d.contractors.map((c) => (
                <li key={c.contractorId} className="py-2">
                  <span className="font-semibold">{c.name}</span>
                  <span className="block text-xs text-ink-500">{c.incidents} incidents · {c.openHazards} open hazards · {c.openActions} open actions ({c.overdueActions} overdue) · {c.failedChecks} failed checks</span>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}
      <Section title="Not yet available">
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5 text-sm">
          {NOT_YET.map(([name, release]) => <li key={name}>{name}<span className="block text-xs text-ink-500">{release}</span></li>)}
        </ul>
      </Section>
    </div>
  );
}
