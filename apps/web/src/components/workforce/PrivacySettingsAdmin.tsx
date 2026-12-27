import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MONITORING_LEVELS, type MonitoringLevel } from '@engineeringos/types';
import { getWorkforcePrivacySettings, updateWorkforcePrivacySettings } from '../../lib/api/workforce.api';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../ui/Listbox';
import { workforceKeys } from '../../lib/query-keys';

// Turns the privacy toggle from read-only into real; the literal switch
// that turns screenshot capture (§2's server-side pipeline) on for the
// company. Off by default; each control fires its own update immediately
// on change, matching the existing dropdown-per-row pattern in
// ReportingLinesAdmin rather than a separate form + save button.
export function PrivacySettingsAdmin() {
  const queryClient = useQueryClient();
  const privacyQuery = useQuery({ queryKey: workforceKeys.privacySettings(), queryFn: getWorkforcePrivacySettings });

  const updateMutation = useMutation({
    mutationFn: (dto: Parameters<typeof updateWorkforcePrivacySettings>[0]) => updateWorkforcePrivacySettings(dto),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.privacySettings() }),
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
