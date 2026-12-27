import type { ComponentProps, ReactNode } from 'react';
import { BarChart } from '../../components/charts/BarChart';
import { StatTile } from '../../components/ui/StatTile';
import { SectionHeader } from '../../components/ui/SectionHeader';
import { MobileFold } from '../../components/ui/MobileFold';

type BarChartProps = ComponentProps<typeof BarChart>;

/** One breakdown chart in a module section: its card title and the chart it holds. */
export interface ReportModuleChart {
  title: string;
  chartTitle: string;
  unit: string;
  data: BarChartProps['data'];
  focalKey?: BarChartProps['focalKey'];
  focalTone?: BarChartProps['focalTone'];
}

/**
 * One module's section on the Reports page (Issues, Snagging, RFIs, QAQC):
 * the same layout for every module, filled from this config.
 */
export interface ReportModuleSectionConfig {
  key: string;
  /** The fold title on a phone, and the section heading unless headerTitle is given. */
  title: string;
  headerTitle?: string;
  /** The one-line implication shown under the heading (and as the fold summary). */
  lead: string;
  tiles: { label: string; value: number; tone?: ComponentProps<typeof StatTile>['tone'] }[];
  /** Appended inside the stat grid, after the tiles. */
  extraTile?: ReactNode;
  /** Between the stat grid and the breakdown. */
  extra?: ReactNode;
  total: number;
  /** Shown in place of the breakdown when the module has no records. */
  emptyText: string;
  /** The breakdown charts; extra is appended inside the chart grid. */
  charts?: { columns: 2 | 3; items: ReportModuleChart[]; extra?: ReactNode };
  /** The breakdown for a module without charts. */
  whenNotEmpty?: ReactNode;
  /** Below the breakdown: open lists and follow-ups. */
  after?: ReactNode;
}

export function ReportModuleSection({ section }: { section: ReportModuleSectionConfig }) {
  const { charts } = section;
  return (
    <MobileFold title={section.title} summary={section.lead}>
    <section className="space-y-4">
      <SectionHeader title={section.headerTitle ?? section.title} />
      <p className="text-sm text-ink-300">
        {section.lead}
      </p>

      <div className="stat-grid">
        {section.tiles.map((t) => <StatTile key={t.label} label={t.label} value={t.value} tone={t.tone} />)}
        {section.extraTile}
      </div>
      {section.extra}

      {section.total === 0 ? (
        <div className="panel tick-frame p-10 text-center text-sm text-ink-500">
          {section.emptyText}
        </div>
      ) : charts ? (
        <div className={`grid grid-cols-1 ${charts.columns === 2 ? 'lg:grid-cols-2' : 'lg:grid-cols-3'} gap-4`}>
          {charts.items.map((c) => (
            <ChartCard key={c.title} title={c.title}>
              <BarChart title={c.chartTitle} unit={c.unit} data={c.data} focalKey={c.focalKey} focalTone={c.focalTone} />
            </ChartCard>
          ))}
          {charts.extra}
        </div>
      ) : section.whenNotEmpty}

      {section.after}
    </section>
    </MobileFold>
  );
}

function ChartCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="panel p-4">
      <div className="text-sm font-semibold text-ink-100 mb-4">{title}</div>
      {children}
    </div>
  );
}
