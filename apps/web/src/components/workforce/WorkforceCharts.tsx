import {
  ResponsiveContainer, PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
} from 'recharts';
import type { ProductivityFactors } from '@engineeringos/types';
import { useThemeColors, type ThemeColors } from '../../lib/hooks/use-theme-colors';
import { chartTooltipStyle } from '../../lib/chart-theme';

// Resolved from the same --rc-* custom properties every Tailwind utility
// class in the app resolves (useThemeColors(), called once per component
// below): recharts needs real hex values, it doesn't read Tailwind
// classes. A fixed, non-themed orange rounds out the rotating series
// palette purely for visual variety, same reasoning as
// RiskIntelligenceSection.tsx's HIGH_HEX constant.
const SERIES_ACCENT_HEX = '#FF7A29';

function seriesPalette(c: ThemeColors): string[] {
  return [c.blueprint, SERIES_ACCENT_HEX, c.ok, c.warn, c.danger, c['ink-500']];
}

export function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="panel p-4">
      <div className="field-label !mb-2">{title}</div>
      <div style={{ width: '100%', height: 220 }}>{children}</div>
    </div>
  );
}

export function StatusPieChart({ data }: { data: { key: string; name: string; value: number }[] }) {
  const themeColors = useThemeColors();
  const SERIES_PALETTE = seriesPalette(themeColors);
  if (data.length === 0) return <EmptyChart />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie data={data} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={80} paddingAngle={2}>
          {data.map((entry, i) => (
            <Cell key={entry.key} fill={SERIES_PALETTE[i % SERIES_PALETTE.length]} stroke={themeColors['base-800']} strokeWidth={1} />
          ))}
        </Pie>
        <Tooltip contentStyle={chartTooltipStyle(themeColors)} />
      </PieChart>
    </ResponsiveContainer>
  );
}

export function CountBarChart({ data }: { data: { key: string; name: string; value: number }[] }) {
  const themeColors = useThemeColors();
  const SERIES_PALETTE = seriesPalette(themeColors);
  if (data.length === 0) return <EmptyChart />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 4, right: 8, bottom: 4, left: -16 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={themeColors['base-700']} vertical={false} />
        <XAxis dataKey="name" tick={{ fill: themeColors['ink-500'], fontSize: 10 }} interval={0} angle={-20} textAnchor="end" height={50} />
        <YAxis tick={{ fill: themeColors['ink-500'], fontSize: 10 }} allowDecimals={false} />
        <Tooltip contentStyle={chartTooltipStyle(themeColors)} cursor={{ fill: 'rgba(79,182,232,0.08)' }} />
        <Bar dataKey="value" radius={[3, 3, 0, 0]}>
          {data.map((entry, i) => (
            <Cell key={entry.key} fill={SERIES_PALETTE[i % SERIES_PALETTE.length]} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

export function EmptyChart() {
  return <div className="h-full flex items-center justify-center text-xs text-ink-500">No data yet</div>;
}

// DeskTime's own signature visual: a single stacked bar of
// productive/neutral/unproductive/unclassified time, in that order, so the
// productive share always reads left-to-right as "how much of this bar is
// green." Segments with 0 seconds render nothing rather than a sliver.
export function ProductivityBar({ factors }: { factors: ProductivityFactors }) {
  const themeColors = useThemeColors();
  const total =
    (factors.productiveSeconds ?? 0) + (factors.neutralSeconds ?? 0) + (factors.unproductiveSeconds ?? 0) + (factors.unclassifiedSeconds ?? 0);
  if (total <= 0) return null;
  const segments: { seconds: number; color: string }[] = [
    { seconds: factors.productiveSeconds ?? 0, color: themeColors.ok },
    { seconds: factors.neutralSeconds ?? 0, color: themeColors['ink-500'] },
    { seconds: factors.unproductiveSeconds ?? 0, color: themeColors.danger },
    { seconds: factors.unclassifiedSeconds ?? 0, color: themeColors.warn },
  ];
  return (
    <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-base-700">
      {segments
        .filter((s) => s.seconds > 0)
        .map((s, i) => (
          <div key={i} style={{ width: `${(s.seconds / total) * 100}%`, backgroundColor: s.color }} />
        ))}
    </div>
  );
}
