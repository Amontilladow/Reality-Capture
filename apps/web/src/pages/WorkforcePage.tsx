import { AnimatedButton } from '../components/ui/AnimatedIcon';
import { COMPANY_ROLE_LABELS } from '../lib/constants/issue-constants';
import aDownload from 'react-useanimations/lib/download';
import { ImageZoom } from '../components/ui/ImageZoom';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ResponsiveContainer, PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
} from 'recharts';
import { PageHeader } from '../components/layout/PageHeader';
import { useThemeColors, type ThemeColors } from '../lib/hooks/use-theme-colors';
import {
  getMyActivitySummary, getMyProductivityScore, getWorkforcePrivacySettings, attributeActivity,
  getMyTeam, listReportingLines, setReportingLine, updateWorkforcePrivacySettings, getMyScreenshots,
  listApplications, updateApplicationClassification, getCompanyReport, type CompanyReportRow,
  setMyShiftPreference, getMyShiftPreferences, assignShift, getMyShifts, getCompanyShifts,
  getMyAbsences, listCompanyAbsences, decideAbsence,
  getGoogleCalendarAuthorizeUrl, getGoogleCalendarStatus, disconnectGoogleCalendar, getTodayCalendarEvents,
  listWorkforceDevices,
} from '../lib/api/workforce.api';
import { listProjects } from '../lib/api/projects.api';
import { listUsers } from '../lib/api/users.api';
import { apiErrorMessage } from '../lib/api/client';
import { useAuthStore } from '../store/auth.store';
import {
  MONITORING_LEVELS, PRODUCTIVITY_CLASSIFICATIONS,
  type MonitoringLevel, type ProductivityClassification, type ProductivityFactors,
} from '@engineeringos/types';
import { Listbox } from '../components/ui/Listbox';
import { Tabs, TabPanel, type TabItem } from '../components/ui/Tabs';
import { StatTile } from '../components/ui/StatTile';
import { WorkforceDevicesAdmin } from '../components/workforce/WorkforceDevicesAdmin';
import { deviceState } from '../components/workforce/device-state';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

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
function tooltipStyle(c: ThemeColors) {
  return { background: c['base-800'], border: `1px solid ${c['base-700']}`, borderRadius: 4, fontSize: 12, color: c['ink-100'] };
}

// Renders '-' instead of "NaN%"/"NaNh NaNm" whenever a numeric field isn't
// actually a finite number; a stale cache, a future backend change, or a
// malformed row must never surface raw NaN to the user (regardless of the
// fact that computeFactors() on the backend already guards its own
// divisions; this is the last line of defense, not a duplicate of that).
function pct(n: number | undefined | null): string {
  return typeof n === 'number' && Number.isFinite(n) ? `${Math.round(n * 100)}%` : '—';
}

function formatHm(seconds: number | undefined | null): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '—';
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}

// productivity_scores.score is a NUMERIC(5,2) column; postgres.js returns
// NUMERIC as a string to avoid precision loss, so `score.score` may arrive
// as "0.00" (a string), not a number, despite the shared type declaring it
// as `number`. Coerce defensively rather than trusting the wire value.
function safeNumber(n: unknown): number | undefined {
  const v = typeof n === 'number' ? n : typeof n === 'string' ? Number(n) : NaN;
  return Number.isFinite(v) ? v : undefined;
}

type WorkforceTab = 'activity' | 'schedule' | 'devices' | 'admin' | 'admin-apps' | 'admin-shifts';

export default function WorkforcePage() {
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  // Workforce is super admin only (the route, the menu and every API call). The flag keeps the admin tabs
  // honest if the page is ever rendered for anyone else: the API would refuse them anyway.
  const isCompanyAdmin = currentUser?.companyRole === 'super_admin';

  const [attributingId, setAttributingId] = useState<string | null>(null);
  // null = viewing your own activity. Set to a team member's userId to
  // view theirs instead; the backend enforces who's actually allowed to
  // see whom (self, weight-based leadership, or reporting-chain
  // visibility); this is just which one the page currently displays.
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  // The Google Calendar OAuth return (?calendar=connected|declined|failed) reports its outcome in the
  // schedule tab's calendar panel, so open there when it is present; otherwise the result is hidden.
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<WorkforceTab>(() => (searchParams.get('calendar') ? 'schedule' : 'activity'));
  const isSelf = selectedUserId === null;

  // Computed once (lazy initializer, not on every render) so both queries
  // below request the exact same window; getMyActivitySummary() and
  // getMyProductivityScore() otherwise default to two different ranges
  // (trailing 7 days vs. ISO week-to-date) while sharing one "Last 7 days"
  // heading. Passing this explicit range to both keeps "Tracked time" and
  // "Productivity score"/"Utilization"/"Engineering share"
  // describing the same period.
  const [{ from, to }] = useState(() => {
    const toDate = new Date();
    const fromDate = new Date(toDate.getTime() - 7 * 24 * 60 * 60 * 1000);
    return { from: fromDate.toISOString(), to: toDate.toISOString() };
  });

  const teamQuery = useQuery({ queryKey: ['workforce', 'team'], queryFn: getMyTeam });
  const selectedMember = teamQuery.data?.find((m) => m.userId === selectedUserId);

  const summaryQuery = useQuery({
    queryKey: ['workforce', 'activities', selectedUserId ?? 'me', from, to],
    queryFn: () => getMyActivitySummary({ from, to }, selectedUserId ?? undefined),
  });
  const productivityQuery = useQuery({
    queryKey: ['workforce', 'productivity', selectedUserId ?? 'me', from, to],
    queryFn: () => getMyProductivityScore({ from, to }, selectedUserId ?? undefined),
  });
  const privacyQuery = useQuery({ queryKey: ['workforce', 'privacy-settings'], queryFn: getWorkforcePrivacySettings });
  const devicesQuery = useQuery({ queryKey: ['workforce', 'devices'], queryFn: listWorkforceDevices, enabled: isCompanyAdmin });
  const enrolledPcs = (devicesQuery.data ?? []).filter((d) => deviceState(d) !== 'removed').length;
  const projectsQuery = useQuery({ queryKey: ['projects', 'all'], queryFn: () => listProjects({ perPage: 100 }) });

  const attributeMutation = useMutation({
    mutationFn: ({ activityId, projectId }: { activityId: string; projectId: string }) => attributeActivity(activityId, projectId),
    onSuccess: () => {
      setAttributingId(null);
      queryClient.invalidateQueries({ queryKey: ['workforce', 'activities', 'me'] });
    },
  });

  const summary = summaryQuery.data;
  const score = productivityQuery.data;
  const factors = score?.factors;
  const scoreValue = score ? safeNumber(score.score) : undefined;

  // Manual project attribution only ever applies to your own activity
  // (POST /workforce/activities/:activityId/attribute is caller-scoped
  // server-side): never shown while viewing a team member's data.
  const tabs: TabItem[] = [
    { key: 'activity', label: 'Activity' },
    { key: 'schedule', label: 'My schedule' },
    // Team admin was one long page; it is three tabs now (user test 19 Dec 2026).
    ...(isCompanyAdmin ? [
      { key: 'devices', label: 'Capture PCs' },
      { key: 'admin', label: 'Monitoring & people' },
      { key: 'admin-apps', label: 'Apps & reports' },
      { key: 'admin-shifts', label: 'Shifts & absences' },
    ] : []),
  ];

  const unattributed = isSelf ? (summary?.activities ?? []).filter((a) => !a.projectId).slice(0, 20) : [];

  return (
    <>
      <PageHeader eyebrow={isSelf ? 'My Activity' : `${selectedMember?.name ?? 'Team member'}'s Activity`} title="Workforce" />

      <div className="p-4 sm:p-6 space-y-8">
        {/* One page held your activity, your schedule and every admin
            setting stacked together; tabs keep each job on its own. */}
        <Tabs items={tabs} active={tab} onChange={(key) => setTab(key as WorkforceTab)} />

        <TabPanel tabKey="activity" active={tab}><div className="space-y-8">
        {isCompanyAdmin && devicesQuery.isSuccess && enrolledPcs === 0 && (
          <div className="panel tick-frame p-4 flex flex-wrap items-center gap-4" role="status">
            <p className="text-sm text-ink-300 mr-auto">
              No PC is enrolled yet, so no activity or screenshots can be recorded. They come only from the M4OS Workforce Agent on
              each employee&apos;s Windows PC, not from using the website.
            </p>
            <button className="btn-primary" onClick={() => setTab('devices')}>Add a PC</button>
          </div>
        )}
        {teamQuery.data && teamQuery.data.length > 0 && (
          <section className="space-y-2">
            <h2 className="font-display text-base font-bold tracking-tight text-ink-100">Team</h2>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setSelectedUserId(null)}
                className={`px-4 py-2 rounded text-xs border ${isSelf ? 'border-blueprint text-blueprint bg-blueprint/10' : 'border-base-600 text-ink-300 hover:bg-base-700'}`}
              >
                Me
              </button>
              {teamQuery.data.map((member) => (
                <button
                  key={member.userId}
                  onClick={() => setSelectedUserId(member.userId)}
                  className={`px-4 py-2 rounded text-xs border ${selectedUserId === member.userId ? 'border-blueprint text-blueprint bg-blueprint/10' : 'border-base-600 text-ink-300 hover:bg-base-700'}`}
                >
                  {member.name} <span className="text-ink-500">· {roleLabel(member.companyRole)}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {privacyQuery.data && (
          <p className="text-xs text-ink-500">
            Monitoring level: <span className="text-ink-300">{privacyQuery.data.monitoringLevel}</span>. Self-view{' '}
            <span className="text-ink-300">{privacyQuery.data.selfViewEnabled ? 'enabled' : 'disabled'}</span>. Screenshots{' '}
            <span className="text-ink-300">{privacyQuery.data.screenshotEnabled ? 'enabled' : 'not used'}</span>.{' '}
            {isSelf
              ? 'You are viewing your own activity. Choose a person above to see theirs.'
              : `You’re viewing ${selectedMember?.name ?? 'a team member'}’s activity. Only the super admin can see this page.`}
          </p>
        )}

        {(summaryQuery.isLoading || productivityQuery.isLoading) && <p className="text-sm text-ink-500">Loading activity…</p>}
        {summaryQuery.isError && <p className="field-error">{apiErrorMessage(summaryQuery.error)}</p>}
        {productivityQuery.isError && <p className="field-error">{apiErrorMessage(productivityQuery.error)}</p>}

        {summary && (
          <section className="space-y-4">
            <h2 className="font-display text-base font-bold tracking-tight text-ink-100">Last 7 days</h2>

            {summary.totalSeconds === 0 ? (
              <div className="panel tick-frame p-10 text-center text-sm text-ink-500">
                No activity recorded yet. Activity appears here once a device is enrolled and reporting.
              </div>
            ) : (
              <>
                <div className="stat-grid">
                  <StatTile label="Tracked time" value={formatHm(summary.totalSeconds)} />
                  <StatTile label="Productivity score" value={scoreValue !== undefined ? scoreValue.toFixed(2) : '—'} tone="blueprint" />
                  {factors && <StatTile label="Utilization" value={pct(factors.utilization)} />}
                  {factors && <StatTile label="Engineering share" value={pct(factors.engineeringShare)} />}
                </div>

                {factors && (
                  <p className="text-xs text-ink-500">
                    Score factors (model {score?.modelVersion}): utilization {pct(factors.utilization)}, engineering share{' '}
                    {pct(factors.engineeringShare)}, from {formatHm(factors.totalActiveSeconds)} of active time. This is one explainable
                    v1 formula, not a ranking. See the factors, not just the number.
                  </p>
                )}

                {factors?.productivityRatio !== undefined && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-ink-500">
                      <span>Productive time (by app classification)</span>
                      <span className="text-ink-300 tabular-nums">{pct(factors.productivityRatio)} productive</span>
                    </div>
                    <ProductivityBar factors={factors} />
                    <div className="stat-grid">
                      <StatTile label="Productive" value={formatHm(factors.productiveSeconds)} tone="ok" />
                      <StatTile label="Neutral" value={formatHm(factors.neutralSeconds)} />
                      <StatTile label="Unproductive" value={formatHm(factors.unproductiveSeconds)} tone="danger" />
                      <StatTile label="Unclassified" value={formatHm(factors.unclassifiedSeconds)} tone="warn" />
                    </div>
                    {(factors.unclassifiedSeconds ?? 0) > 0 && isCompanyAdmin && (
                      <p className="text-xs text-ink-500">
                        Some time is in apps nobody has classified yet. See “Application productivity” under Apps &amp; reports.
                      </p>
                    )}
                    {(factors.privateSeconds ?? 0) > 0 && (
                      <p className="text-xs text-ink-500">
                        Private time: <span className="text-ink-300 tabular-nums">{formatHm(factors.privateSeconds)}</span>, counted as
                        tracked time, but app/window details were never captured while Private Time was on.
                      </p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <ChartCard title="By application">
                    <CountBarChart data={summary.byApplication.slice(0, 8).map((d) => ({ key: d.label, name: d.label, value: Math.round(d.seconds / 60) }))} />
                  </ChartCard>
                  <ChartCard title="By activity type">
                    <StatusPieChart data={summary.byActivityType.map((d) => ({ key: d.label, name: d.label, value: Math.round(d.seconds / 60) }))} />
                  </ChartCard>
                </div>
              </>
            )}

            {summary.byProject.length > 0 && (
              <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                      <th className="px-4 py-2 font-medium">Project</th>
                      <th className="px-4 py-2 font-medium">Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.byProject.map((p) => (
                      <tr key={p.label} className="border-b border-base-700/60 last:border-0">
                        <td className="px-4 py-2">{p.label}</td>
                        <td className="px-4 py-2 text-ink-300 tabular-nums">{formatHm(p.seconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {(selectedUserId ?? currentUser?.id) && (
          <ScreenshotsPanel
            userId={selectedUserId ?? currentUser!.id}
            from={from}
            to={to}
            screenshotsEnabled={privacyQuery.data?.screenshotEnabled}
          />
        )}


        {unattributed.length > 0 && (
          <section className="space-y-4">
            <h2 className="font-display text-base font-bold tracking-tight text-ink-100">Unattributed activity</h2>
            <p className="text-xs text-ink-500">
              These activities have no confident project attribution yet. Assign one manually. A manual selection is always recorded at 100%
              confidence, since only you can say for certain.
            </p>
            <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                    <th className="px-4 py-2 font-medium">Application</th>
                    <th className="px-4 py-2 font-medium">Duration</th>
                    <th className="px-4 py-2 font-medium">Project</th>
                  </tr>
                </thead>
                <tbody>
                  {unattributed.map((activity) => (
                    <tr key={activity.id} className="border-b border-base-700/60 last:border-0">
                      <td className="px-4 py-2">
                        {activity.applicationName ?? activity.applicationNameRaw}
                        {activity.windowTitle && (
                          <span className="block text-xs text-ink-500 truncate max-w-xs" title={activity.windowTitle}>
                            {activity.windowTitle}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-ink-500 tabular-nums">{formatHm(activity.durationSeconds)}</td>
                      <td className="px-4 py-2">
                        <Listbox aria-label="Role"
                          className="field-input !py-2 !text-xs"
                          value=""
                          disabled={attributingId === activity.id && attributeMutation.isPending}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            setAttributingId(activity.id);
                            attributeMutation.mutate({ activityId: activity.id, projectId: e.target.value });
                          }}
                        >
                          <option value="">Assign to project…</option>
                          {(projectsQuery.data?.data ?? []).map((project) => (
                            <option key={project.id} value={project.id}>{project.name}</option>
                          ))}
                        </Listbox>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {attributeMutation.isError && <p className="field-error">{apiErrorMessage(attributeMutation.error)}</p>}
          </section>
        )}

        </div></TabPanel>

        <TabPanel tabKey="schedule" active={tab}><div className="space-y-8">
          <MyScheduling />
          <CalendarIntegrationPanel />
        </div></TabPanel>

        {isCompanyAdmin && (
          <>
          <TabPanel tabKey="devices" active={tab}><div className="space-y-8">
            <WorkforceDevicesAdmin />
          </div></TabPanel>
          <TabPanel tabKey="admin" active={tab}><div className="space-y-8">
            <PrivacySettingsAdmin />
            <ReportingLinesAdmin />
          </div></TabPanel>
          <TabPanel tabKey="admin-apps" active={tab}><div className="space-y-8">
            <ApplicationsAdmin />
            <CompanyReportAdmin from={from} to={to} />
          </div></TabPanel>
          <TabPanel tabKey="admin-shifts" active={tab}><div className="space-y-8">
            <ShiftSchedulingAdmin />
            <AbsenceRequestsAdmin />
          </div></TabPanel>
          </>
        )}
      </div>
    </>
  );
}

// Chronological thumbnail strip for one user's screenshots in the same
// from/to range the rest of the page uses, click-to-enlarge. Renders an
// honest empty state (screenshots off, or none yet) instead of ever
// showing a broken image icon; `url` is only used once a row actually
// has one (a presigned URL that failed to resolve server-side is filtered
// out, not rendered broken).
// screenshotsEnabled is undefined until the company's setting has loaded:
// the panel then says it is loading instead of "not enabled", which read as
// a contradiction next to the admin's ticked box (user test 19 Dec 2026).
function ScreenshotsPanel({ userId, from, to, screenshotsEnabled: enabledSetting }: { userId: string; from: string; to: string; screenshotsEnabled: boolean | undefined }) {
  const screenshotsEnabled = enabledSetting === true;
  const [enlarged, setEnlarged] = useState<string | null>(null);
  const screenshotsQuery = useQuery({
    queryKey: ['workforce', 'screenshots', userId, from, to],
    queryFn: () => getMyScreenshots(userId, { from, to }),
    enabled: screenshotsEnabled,
  });

  return (
    <section className="space-y-2">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100">Screenshots</h2>

      {enabledSetting === undefined && <p className="text-sm text-ink-500">Loading screenshot settings…</p>}
      {enabledSetting === false && (
        <div className="panel tick-frame p-6 text-center text-sm text-ink-500">Screenshots are not enabled for this company.</div>
      )}

      {screenshotsEnabled && screenshotsQuery.isLoading && <p className="text-sm text-ink-500">Loading screenshots…</p>}
      {screenshotsEnabled && screenshotsQuery.isError && <p className="field-error">{apiErrorMessage(screenshotsQuery.error)}</p>}

      {screenshotsEnabled && !screenshotsQuery.isLoading && (screenshotsQuery.data ?? []).filter((s) => s.url).length === 0 && (
        <div className="panel tick-frame p-6 text-center text-sm text-ink-500">No screenshots captured in this range yet.</div>
      )}

      {screenshotsEnabled && (screenshotsQuery.data ?? []).filter((s) => s.url).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {(screenshotsQuery.data ?? []).filter((s) => s.url).map((s) => (
            <button
              key={s.id}
              onClick={() => setEnlarged(s.url)}
              className="w-28 h-20 overflow-hidden rounded border border-base-600 hover:border-blueprint shrink-0"
              title={new Date(s.capturedAt).toLocaleString()}
            >
              <img src={s.url!} alt={`Screenshot captured ${new Date(s.capturedAt).toLocaleString()}`} loading="lazy" className="w-full h-full object-cover" />
            </button>
          ))}
        </div>
      )}

      <ImageZoom src={enlarged} alt="Enlarged screenshot" onClose={() => setEnlarged(null)} />
    </section>
  );
}

// Self-service: "which days/times do I prefer to work" (DeskTime's own
// shift-preference grid, considered (not guaranteed) by whoever
// builds the actual schedule) + "my upcoming assigned shifts" + "request
// time off" + "my absence requests." Always about the logged-in user
// themselves, regardless of which team member's activity the rest of the
// page is currently showing; there's no "view someone else's
// preferences" concept here, only a manager viewing their assigned shifts
// (a separate, visibility-checked route not used by this component).
function MyScheduling() {
  const queryClient = useQueryClient();
  const preferencesQuery = useQuery({ queryKey: ['workforce', 'shift-preferences', 'me'], queryFn: getMyShiftPreferences });
  const shiftsQuery = useQuery({ queryKey: ['workforce', 'shifts', 'me'], queryFn: () => getMyShifts() });
  const absencesQuery = useQuery({ queryKey: ['workforce', 'absences', 'me'], queryFn: () => getMyAbsences() });

  const preferenceMutation = useMutation({
    mutationFn: (dto: Parameters<typeof setMyShiftPreference>[0]) => setMyShiftPreference(dto),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['workforce', 'shift-preferences', 'me'] }),
  });

  const preferenceByDay = new Map((preferencesQuery.data ?? []).map((p) => [p.dayOfWeek, p]));

  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100">My schedule</h2>

      <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-ink-500 border-b border-base-600">
              <th className="px-4 py-2 font-medium">Day</th>
              <th className="px-4 py-2 font-medium">Preferred?</th>
              <th className="px-4 py-2 font-medium">Start</th>
              <th className="px-4 py-2 font-medium">End</th>
            </tr>
          </thead>
          <tbody>
            {DAY_NAMES.map((name, dayOfWeek) => {
              const pref = preferenceByDay.get(dayOfWeek);
              return (
                <tr key={dayOfWeek} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2">{name}</td>
                  <td className="px-4 py-2">
                    <input
                      type="checkbox"
                      aria-label={`${name}: preferred working day`}
                      checked={pref?.preferred ?? false}
                      disabled={preferenceMutation.isPending}
                      onChange={(e) => preferenceMutation.mutate({
                        dayOfWeek, preferred: e.target.checked, startTime: pref?.startTime, endTime: pref?.endTime,
                      })}
                    />
                  </td>
                  <td className="px-4 py-2">
                    <input
                      type="time"
                      aria-label={`${name}: start time`}
                      className="field-input !py-2 !text-xs"
                      defaultValue={pref?.startTime ?? ''}
                      disabled={preferenceMutation.isPending}
                      onBlur={(e) => {
                        if (e.target.value && e.target.value !== pref?.startTime) {
                          preferenceMutation.mutate({ dayOfWeek, preferred: pref?.preferred ?? true, startTime: e.target.value, endTime: pref?.endTime });
                        }
                      }}
                    />
                  </td>
                  <td className="px-4 py-2">
                    <input
                      type="time"
                      aria-label={`${name}: end time`}
                      className="field-input !py-2 !text-xs"
                      defaultValue={pref?.endTime ?? ''}
                      disabled={preferenceMutation.isPending}
                      onBlur={(e) => {
                        if (e.target.value && e.target.value !== pref?.endTime) {
                          preferenceMutation.mutate({ dayOfWeek, preferred: pref?.preferred ?? true, startTime: pref?.startTime, endTime: e.target.value });
                        }
                      }}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {preferenceMutation.isError && <p className="field-error">{apiErrorMessage(preferenceMutation.error)}</p>}

      <div>
        <h3 className="text-sm font-semibold text-ink-100 mb-2">My upcoming shifts</h3>
        {shiftsQuery.data && shiftsQuery.data.length === 0 && <p className="text-sm text-ink-500">No shifts assigned yet.</p>}
        {shiftsQuery.data && shiftsQuery.data.length > 0 && (
          <ul className="text-sm space-y-2">
            {shiftsQuery.data.map((s) => (
              <li key={s.id} className="text-ink-300">
                {s.shiftDate} <span className="text-ink-500">{s.startTime} to {s.endTime}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Leave and time off are asked for in one place, Requests, where the
          approval chain runs (user test 19 Dec 2026). Absences raised here
          before stay listed below. */}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-ink-100">Time off</h3>
        <p className="text-sm text-ink-500">
          Ask for leave or time off in <Link to="/projects/requests" className="text-blueprint hover:text-blueprint-hover">Requests</Link>.
        </p>
      </div>

      {absencesQuery.data && absencesQuery.data.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-ink-100 mb-2">Earlier absence requests</h3>
          <ul className="text-sm space-y-2">
            {absencesQuery.data.map((a) => (
              <li key={a.id} className="text-ink-300">
                {a.startDate} → {a.endDate} <span className="text-ink-500">{a.absenceType}</span>{' '}
                <span className={a.status === 'approved' ? 'text-ok' : a.status === 'denied' ? 'text-danger' : 'text-warn'}>{a.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

// Self-service Google Calendar connect/disconnect + "today's meetings."
// The connect button is a full-page navigation (not a fetch) because
// Google's OAuth consent screen is a real page the browser has to load;
// there's no XHR way to do this. `?calendar=connected|declined|failed` is
// how GET /workforce/calendar-integration/google-calendar/callback reports
// its outcome back after redirecting the browser here.
function CalendarIntegrationPanel() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const outcome = searchParams.get('calendar');

  const statusQuery = useQuery({ queryKey: ['workforce', 'calendar-integration', 'status'], queryFn: getGoogleCalendarStatus });
  const eventsQuery = useQuery({
    queryKey: ['workforce', 'calendar-integration', 'events', 'today'],
    queryFn: getTodayCalendarEvents,
    enabled: !!statusQuery.data?.connected,
  });

  const connectMutation = useMutation({
    mutationFn: getGoogleCalendarAuthorizeUrl,
    onSuccess: (url) => { window.location.href = url; },
  });
  const disconnectMutation = useMutation({
    mutationFn: disconnectGoogleCalendar,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['workforce', 'calendar-integration'] }),
  });

  const clearOutcome = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('calendar');
    setSearchParams(next, { replace: true });
  };

  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100">Calendar integration</h2>

      {outcome && (
        <div className={`panel tick-frame p-4 text-sm flex items-center justify-between ${outcome === 'connected' ? 'text-ok' : 'text-danger'}`}>
          <span>
            {outcome === 'connected' && 'Google Calendar connected.'}
            {outcome === 'declined' && 'Google Calendar connection was declined.'}
            {outcome === 'failed' && 'Could not connect Google Calendar. Please try again.'}
          </span>
          <button className="text-ink-500 hover:text-ink-300 text-xs" onClick={clearOutcome}>Dismiss</button>
        </div>
      )}

      {connectMutation.isError && <p className="field-error">{apiErrorMessage(connectMutation.error)}</p>}
      {disconnectMutation.isError && <p className="field-error">{apiErrorMessage(disconnectMutation.error)}</p>}

      {statusQuery.data && !statusQuery.data.connected && (
        <button className="btn-secondary !py-2 !px-4 " disabled={connectMutation.isPending} onClick={() => connectMutation.mutate()}>
          Connect Google Calendar
        </button>
      )}

      {statusQuery.data?.connected && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs text-ink-500">
              Connected {statusQuery.data.connectedAt ? new Date(statusQuery.data.connectedAt).toLocaleDateString() : ''}, read-only access
              to event times, never edited or shared beyond this view.
            </p>
            <button className="btn-secondary !py-2 !px-2 " disabled={disconnectMutation.isPending} onClick={() => disconnectMutation.mutate()}>
              Disconnect
            </button>
          </div>
          <h3 className="text-sm font-semibold text-ink-100">Today's meetings</h3>
          {eventsQuery.isLoading && <p className="text-sm text-ink-500">Loading…</p>}
          {eventsQuery.isError && <p className="field-error">{apiErrorMessage(eventsQuery.error)}</p>}
          {eventsQuery.data && eventsQuery.data.length === 0 && <p className="text-sm text-ink-500">No events today.</p>}
          {eventsQuery.data && eventsQuery.data.length > 0 && (
            <ul className="text-sm space-y-2">
              {eventsQuery.data.map((e) => (
                <li key={e.id} className="text-ink-300">
                  {new Date(e.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} to {new Date(e.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  {' '}<span className="text-ink-500">{e.title}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

// Turns the privacy toggle from read-only into real; the literal switch
// that turns screenshot capture (§2's server-side pipeline) on for the
// company. Off by default; each control fires its own update immediately
// on change, matching the existing dropdown-per-row pattern in
// ReportingLinesAdmin rather than a separate form + save button.
function PrivacySettingsAdmin() {
  const queryClient = useQueryClient();
  const privacyQuery = useQuery({ queryKey: ['workforce', 'privacy-settings'], queryFn: getWorkforcePrivacySettings });

  const updateMutation = useMutation({
    mutationFn: (dto: Parameters<typeof updateWorkforcePrivacySettings>[0]) => updateWorkforcePrivacySettings(dto),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['workforce', 'privacy-settings'] }),
  });

  const settings = privacyQuery.data;

  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100 flex flex-wrap items-center gap-2">Privacy & monitoring settings <span className="badge bg-blueprint/15 text-blueprint">Admin</span></h2>
      {privacyQuery.isLoading && <p className="text-sm text-ink-500">Loading…</p>}
      {updateMutation.isError && <p className="field-error">{apiErrorMessage(updateMutation.error)}</p>}
      {settings && (
        <div className="panel tick-frame p-4 space-y-4 max-w-xl">
          <label className="block space-y-2">
            <div className="text-xs text-ink-500 font-medium">Monitoring level</div>
            <Listbox aria-label="Monitoring level"
              className="field-input"
              value={settings.monitoringLevel}
              disabled={updateMutation.isPending}
              onChange={(e) => updateMutation.mutate({ monitoringLevel: e.target.value as MonitoringLevel })}
            >
              {MONITORING_LEVELS.map((level) => (
                <option key={level} value={level}>{level}</option>
              ))}
            </Listbox>
          </label>

          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-2"
              checked={settings.screenshotEnabled}
              disabled={updateMutation.isPending}
              onChange={(e) => updateMutation.mutate({ screenshotEnabled: e.target.checked })}
            />
            <span className="text-sm">
              Enable periodic screenshot capture
              <span className="block text-xs text-ink-500">
                {settings.screenshotEnabled ? 'On for this company.' : 'Off for this company.'} Confirm your company’s employee-monitoring disclosure requirements before turning this on.
              </span>
            </span>
          </label>

          <label className="block space-y-2">
            <div className="text-xs text-ink-500 font-medium">Screenshot every</div>
            <Listbox aria-label="Screenshot interval"
              className="field-input"
              value={String(settings.screenshotIntervalMinutes ?? 30)}
              disabled={updateMutation.isPending || !settings.screenshotEnabled}
              onChange={(e) => updateMutation.mutate({ screenshotIntervalMinutes: Number(e.target.value) })}
            >
              {[10, 15, 30, 60, 90, 120].map((m) => <option key={m} value={String(m)}>{m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? '' : 's'}`}</option>)}
            </Listbox>
            <div className="text-xs text-ink-500">Each PC takes one screenshot of all its screens at about this interval, never while the PC is locked or idle.</div>
          </label>

          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-2"
              checked={settings.windowTitleEnabled}
              disabled={updateMutation.isPending}
              onChange={(e) => updateMutation.mutate({ windowTitleEnabled: e.target.checked })}
            />
            <span className="text-sm">
              Enable window title capture
              <span className="block text-xs text-ink-500">
                Off by default. More revealing than the app name alone: a title can carry a document name, email subject, or
                browser tab title. Confirm your company’s employee-monitoring disclosure requirements before turning this on.
              </span>
            </span>
          </label>

          <label className="block space-y-2">
            <div className="text-xs text-ink-500 font-medium">Retention (days)</div>
            <input
              type="number"
              className="field-input"
              min={1}
              max={3650}
              defaultValue={settings.retentionDays}
              disabled={updateMutation.isPending}
              onBlur={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value) && value !== settings.retentionDays) updateMutation.mutate({ retentionDays: value });
              }}
            />
          </label>
        </div>
      )}
    </section>
  );
}

// Minimal company-admin-only screen for setting who reports to whom;
// not an org-chart builder, just a table with one "manager" dropdown per
// row (per the brief's own scope: "this is not an HRIS"). Gated
// client-side on the current user's companyRole for display only; the
// actual enforcement is server-side (@Roles('company_admin') on
// ReportingLinesController).
function ReportingLinesAdmin() {
  const queryClient = useQueryClient();
  const usersQuery = useQuery({ queryKey: ['users', 'all'], queryFn: listUsers });
  const linesQuery = useQuery({ queryKey: ['workforce', 'reporting-lines'], queryFn: listReportingLines });

  const setManagerMutation = useMutation({
    mutationFn: ({ userId, managerId }: { userId: string; managerId: string }) => setReportingLine(userId, managerId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['workforce', 'reporting-lines'] }),
  });

  const managerByUserId = new Map((linesQuery.data ?? []).map((line) => [line.userId, line.managerId]));
  const users = usersQuery.data?.data ?? [];

  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100 flex flex-wrap items-center gap-2">Reporting lines <span className="badge bg-blueprint/15 text-blueprint">Admin</span></h2>
      <p className="text-xs text-ink-500">
        Sets who a manager sees in their Workforce team view: direct reports and, transitively, the people who report to them.
      </p>
      {(usersQuery.isLoading || linesQuery.isLoading) && <p className="text-sm text-ink-500">Loading company users…</p>}
      {setManagerMutation.isError && <p className="field-error">{apiErrorMessage(setManagerMutation.error)}</p>}
      {users.length > 0 && (
        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">User</th>
                <th className="px-4 py-2 font-medium">Role</th>
                <th className="px-4 py-2 font-medium">Manager</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2">{user.firstName} {user.lastName}</td>
                  <td className="px-4 py-2 text-ink-500">{roleLabel(user.companyRole)}</td>
                  <td className="px-4 py-2">
                    <Listbox aria-label="Manager"
                      className="field-input !py-2 !text-xs"
                      value={managerByUserId.get(user.id) ?? ''}
                      disabled={setManagerMutation.isPending}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        setManagerMutation.mutate({ userId: user.id, managerId: e.target.value });
                      }}
                    >
                      <option value="">No manager set</option>
                      {users.filter((candidate) => candidate.id !== user.id).map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>{candidate.firstName} {candidate.lastName}</option>
                      ))}
                    </Listbox>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}


// Builds a CSV blob client-side from already-fetched report rows and
// triggers a browser download; DeskTime's own "export report" button.
// No server-side export endpoint needed since the JSON the page already
// has is the same data a CSV would contain.
function downloadCompanyReportCsv(rows: CompanyReportRow[], from: string, to: string) {
  const header = ['Name', 'Role', 'Tracked time (h)', 'Productive (h)', 'Neutral (h)', 'Unproductive (h)', 'Unclassified (h)', 'Productive %'];
  const toHours = (seconds: number) => (seconds / 3600).toFixed(2);
  const lines = rows.map((r) => [
    r.name, r.companyRole, toHours(r.totalActiveSeconds), toHours(r.productiveSeconds),
    toHours(r.neutralSeconds), toHours(r.unproductiveSeconds), toHours(r.unclassifiedSeconds),
    Math.round(r.productivityRatio * 100).toString(),
  ]);
  // Quote every field and escape embedded quotes; a name/role containing
  // a comma must never silently shift columns in the exported file.
  const csv = [header, ...lines].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `workforce-report_${from.slice(0, 10)}_${to.slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// Company-wide report (admin): every active employee's tracked and
// productive/neutral/unproductive time for the shared page range, plus a
// CSV export button. DeskTime's own "Reports" screen; unlike the rest of
// this page (self-view or one team member at a time), this is
// deliberately the whole company at once, since it's an admin/payroll/
// compliance artifact rather than a manager's team view.
function CompanyReportAdmin({ from, to }: { from: string; to: string }) {
  const reportQuery = useQuery({ queryKey: ['workforce', 'reports', 'company-summary', from, to], queryFn: () => getCompanyReport({ from, to }) });
  const rows = reportQuery.data ?? [];

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-base font-bold tracking-tight text-ink-100 flex flex-wrap items-center gap-2">Company report <span className="badge bg-blueprint/15 text-blueprint">Admin</span></h2>
        {rows.length > 0 && (
          <AnimatedButton animation={aDownload} className="btn-secondary !py-2 !px-4 " onClick={() => downloadCompanyReportCsv(rows, from, to)}>
            Export CSV
          </AnimatedButton>
        )}
      </div>
      <p className="text-xs text-ink-500">Every active employee's tracked and productive time for the same period shown above.</p>
      {reportQuery.isLoading && <p className="text-sm text-ink-500">Loading report…</p>}
      {reportQuery.isError && <p className="field-error">{apiErrorMessage(reportQuery.error)}</p>}
      {rows.length > 0 && (
        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">Employee</th>
                <th className="px-4 py-2 font-medium">Tracked time</th>
                <th className="px-4 py-2 font-medium">Productive</th>
                <th className="px-4 py-2 font-medium">Unproductive</th>
                <th className="px-4 py-2 font-medium">Productive %</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.userId} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2">{r.name} <span className="text-ink-500">· {roleLabel(r.companyRole)}</span></td>
                  <td className="px-4 py-2 text-ink-300 tabular-nums">{formatHm(r.totalActiveSeconds)}</td>
                  <td className="px-4 py-2 text-ok tabular-nums">{formatHm(r.productiveSeconds)}</td>
                  <td className="px-4 py-2 text-danger tabular-nums">{formatHm(r.unproductiveSeconds)}</td>
                  <td className="px-4 py-2 text-ink-300 tabular-nums">{pct(r.productivityRatio)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// Company-admin-only: assign shifts and see the company-wide schedule for
// the next two weeks (SchedulingService's own default lookahead window --
// no date picker in this minimal MVP, same "not an HRIS" scope as
// ReportingLinesAdmin's plain table).
function ShiftSchedulingAdmin() {
  const queryClient = useQueryClient();
  const usersQuery = useQuery({ queryKey: ['users', 'all'], queryFn: listUsers });
  const shiftsQuery = useQuery({ queryKey: ['workforce', 'shifts', 'company'], queryFn: () => getCompanyShifts() });

  const [form, setForm] = useState({ userId: '', shiftDate: '', startTime: '', endTime: '' });

  const assignMutation = useMutation({
    mutationFn: (dto: Parameters<typeof assignShift>[0]) => assignShift(dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workforce', 'shifts', 'company'] });
      setForm({ userId: '', shiftDate: '', startTime: '', endTime: '' });
    },
  });

  const users = usersQuery.data?.data ?? [];
  const shifts = shiftsQuery.data ?? [];

  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100 flex flex-wrap items-center gap-2">Shift schedule <span className="badge bg-blueprint/15 text-blueprint">Admin</span></h2>
      <p className="text-xs text-ink-500">Assign a shift, and see everyone's assigned shifts for the next two weeks.</p>

      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-xs text-ink-500">
          Employee
          <Listbox aria-label="User" className="field-input !py-2 !text-xs block" value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })}>
            <option value="">Select…</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.firstName} {u.lastName}</option>)}
          </Listbox>
        </label>
        <label className="text-xs text-ink-500">
          Date
          <input type="date" className="field-input !py-2 !text-xs block" value={form.shiftDate} onChange={(e) => setForm({ ...form, shiftDate: e.target.value })} />
        </label>
        <label className="text-xs text-ink-500">
          Start
          <input type="time" className="field-input !py-2 !text-xs block" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
        </label>
        <label className="text-xs text-ink-500">
          End
          <input type="time" className="field-input !py-2 !text-xs block" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
        </label>
        <button
          className="btn-secondary !py-2 !px-4 "
          disabled={!form.userId || !form.shiftDate || !form.startTime || !form.endTime || assignMutation.isPending}
          onClick={() => assignMutation.mutate(form)}
        >
          Assign
        </button>
      </div>
      {assignMutation.isError && <p className="field-error">{apiErrorMessage(assignMutation.error)}</p>}

      {shifts.length === 0 ? (
        <p className="text-sm text-ink-500">No shifts assigned in this window yet.</p>
      ) : (
        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">Date</th>
                <th className="px-4 py-2 font-medium">Employee</th>
                <th className="px-4 py-2 font-medium">Shift</th>
              </tr>
            </thead>
            <tbody>
              {shifts.map((s) => (
                <tr key={s.id} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2 tabular-nums">{s.shiftDate}</td>
                  <td className="px-4 py-2">{s.firstName} {s.lastName}</td>
                  <td className="px-4 py-2 text-ink-300 tabular-nums">{s.startTime} to {s.endTime}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// Company-admin-only: the actionable queue of pending absence requests,
// approve/deny inline. Deliberately shows pending-only (SchedulingService's
// own default) rather than a full history table.
function AbsenceRequestsAdmin() {
  const queryClient = useQueryClient();
  const absencesQuery = useQuery({ queryKey: ['workforce', 'absences', 'company'], queryFn: () => listCompanyAbsences() });

  const decideMutation = useMutation({
    mutationFn: ({ absenceId, status }: { absenceId: string; status: 'approved' | 'denied' }) => decideAbsence(absenceId, status),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['workforce', 'absences', 'company'] }),
  });

  const absences = absencesQuery.data ?? [];

  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100 flex flex-wrap items-center gap-2">Absence requests <span className="badge bg-blueprint/15 text-blueprint">Admin</span></h2>
      {decideMutation.isError && <p className="field-error">{apiErrorMessage(decideMutation.error)}</p>}
      {absences.length === 0 ? (
        <p className="text-sm text-ink-500">No pending absence requests.</p>
      ) : (
        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">Employee</th>
                <th className="px-4 py-2 font-medium">Type</th>
                <th className="px-4 py-2 font-medium">Dates</th>
                <th className="px-4 py-2 font-medium">Reason</th>
                <th className="px-4 py-2 font-medium">Decision</th>
              </tr>
            </thead>
            <tbody>
              {absences.map((a) => (
                <tr key={a.id} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2">{a.firstName} {a.lastName}</td>
                  <td className="px-4 py-2 text-ink-500">{a.absenceType}</td>
                  <td className="px-4 py-2 tabular-nums">{a.startDate} → {a.endDate}</td>
                  <td className="px-4 py-2 text-ink-500">{a.reason ?? '—'}</td>
                  <td className="px-4 py-2">
                    <div className="flex gap-2">
                      <button
                        className="btn-secondary !py-2 !px-2 text-ok"
                        disabled={decideMutation.isPending}
                        onClick={() => decideMutation.mutate({ absenceId: a.id, status: 'approved' })}
                      >
                        Approve
                      </button>
                      <button
                        className="btn-secondary !py-2 !px-2 text-danger"
                        disabled={decideMutation.isPending}
                        onClick={() => decideMutation.mutate({ absenceId: a.id, status: 'denied' })}
                      >
                        Deny
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}


// DeskTime's own signature visual: a single stacked bar of
// productive/neutral/unproductive/unclassified time, in that order, so the
// productive share always reads left-to-right as "how much of this bar is
// green." Segments with 0 seconds render nothing rather than a sliver.
function ProductivityBar({ factors }: { factors: ProductivityFactors }) {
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

// Company-admin-only screen for classifying each app the desktop agent has
// reported as Productive / Neutral / Unproductive, the equivalent of DeskTime's own
// "Productivity Calculation" screen. New apps appear here already, as
// 'unclassified', the moment the agent first reports them (see
// ActivitiesService.ingest()'s auto-registration), so an admin doesn't have
// to pre-populate the registry before it starts working.
function ApplicationsAdmin() {
  const queryClient = useQueryClient();
  const appsQuery = useQuery({ queryKey: ['workforce', 'applications'], queryFn: listApplications });

  const classifyMutation = useMutation({
    mutationFn: ({ id, classification }: { id: string; classification: ProductivityClassification }) =>
      updateApplicationClassification(id, classification),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['workforce', 'applications'] }),
  });

  const apps = [...(appsQuery.data ?? [])].sort((a, b) => {
    if (a.productivityClassification === 'unclassified' && b.productivityClassification !== 'unclassified') return -1;
    if (b.productivityClassification === 'unclassified' && a.productivityClassification !== 'unclassified') return 1;
    return a.name.localeCompare(b.name);
  });
  const unclassifiedCount = apps.filter((a) => a.productivityClassification === 'unclassified').length;

  return (
    <section className="space-y-4">
      <h2 className="font-display text-base font-bold tracking-tight text-ink-100 flex flex-wrap items-center gap-2">Application productivity <span className="badge bg-blueprint/15 text-blueprint">Admin</span></h2>
      <p className="text-xs text-ink-500">
        Classify each app or executable the agent has reported as productive, neutral, or unproductive for your team’s work. This
        drives the productivity breakdown above. {unclassifiedCount > 0 && `${unclassifiedCount} app(s) still need review.`}
      </p>
      {appsQuery.isLoading && <p className="text-sm text-ink-500">Loading applications…</p>}
      {classifyMutation.isError && <p className="field-error">{apiErrorMessage(classifyMutation.error)}</p>}
      {apps.length === 0 && !appsQuery.isLoading && (
        <div className="panel tick-frame p-6 text-center text-sm text-ink-500">
          No applications reported yet. They appear here automatically once a device is enrolled and reporting.
        </div>
      )}
      {apps.length > 0 && (
        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                <th className="px-4 py-2 font-medium">Application</th>
                <th className="px-4 py-2 font-medium">Match pattern</th>
                <th className="px-4 py-2 font-medium">Classification</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((app) => (
                <tr key={app.id} className="border-b border-base-700/60 last:border-0">
                  <td className="px-4 py-2">{app.name}</td>
                  <td className="px-4 py-2 text-ink-500 font-mono text-xs">{app.matchPattern}</td>
                  <td className="px-4 py-2">
                    <Listbox aria-label="Productivity classification"
                      className="field-input !py-2 !text-xs"
                      value={app.productivityClassification}
                      disabled={classifyMutation.isPending}
                      onChange={(e) => classifyMutation.mutate({ id: app.id, classification: e.target.value as ProductivityClassification })}
                    >
                      {PRODUCTIVITY_CLASSIFICATIONS.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </Listbox>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="panel p-4">
      <div className="field-label !mb-2">{title}</div>
      <div style={{ width: '100%', height: 220 }}>{children}</div>
    </div>
  );
}

function StatusPieChart({ data }: { data: { key: string; name: string; value: number }[] }) {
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
        <Tooltip contentStyle={tooltipStyle(themeColors)} />
      </PieChart>
    </ResponsiveContainer>
  );
}

function CountBarChart({ data }: { data: { key: string; name: string; value: number }[] }) {
  const themeColors = useThemeColors();
  const SERIES_PALETTE = seriesPalette(themeColors);
  if (data.length === 0) return <EmptyChart />;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 4, right: 8, bottom: 4, left: -16 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={themeColors['base-700']} vertical={false} />
        <XAxis dataKey="name" tick={{ fill: themeColors['ink-500'], fontSize: 10 }} interval={0} angle={-20} textAnchor="end" height={50} />
        <YAxis tick={{ fill: themeColors['ink-500'], fontSize: 10 }} allowDecimals={false} />
        <Tooltip contentStyle={tooltipStyle(themeColors)} cursor={{ fill: 'rgba(79,182,232,0.08)' }} />
        <Bar dataKey="value" radius={[3, 3, 0, 0]}>
          {data.map((entry, i) => (
            <Cell key={entry.key} fill={SERIES_PALETTE[i % SERIES_PALETTE.length]} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function EmptyChart() {
  return <div className="h-full flex items-center justify-center text-xs text-ink-500">No data yet</div>;
}

// Role codes read as titles ("Technical manager", not "technical_manager";
// user test 19 Dec 2026).
function roleLabel(role: string | null | undefined): string {
  if (!role) return '';
  return (COMPANY_ROLE_LABELS as Record<string, string>)[role] ?? role.replace(/_/g, ' ');
}
