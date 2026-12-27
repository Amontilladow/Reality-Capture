import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getMyAbsences, getMyShiftPreferences, getMyShifts, setMyShiftPreference } from '../../lib/api/workforce.api';
import { apiErrorMessage } from '../../lib/api/client';
import { DAY_NAMES } from './workforce-format';
import { workforceKeys } from '../../lib/query-keys';

// Self-service: "which days/times do I prefer to work" (DeskTime's own
// shift-preference grid, considered (not guaranteed) by whoever
// builds the actual schedule) + "my upcoming assigned shifts" + "request
// time off" + "my absence requests." Always about the logged-in user
// themselves, regardless of which team member's activity the rest of the
// page is currently showing; there's no "view someone else's
// preferences" concept here, only a manager viewing their assigned shifts
// (a separate, visibility-checked route not used by this component).
export function MyScheduling() {
  const queryClient = useQueryClient();
  const preferencesQuery = useQuery({ queryKey: workforceKeys.shiftPreferences('me'), queryFn: getMyShiftPreferences });
  const shiftsQuery = useQuery({ queryKey: workforceKeys.shifts('me'), queryFn: () => getMyShifts() });
  const absencesQuery = useQuery({ queryKey: workforceKeys.absences('me'), queryFn: () => getMyAbsences() });

  const preferenceMutation = useMutation({
    mutationFn: (dto: Parameters<typeof setMyShiftPreference>[0]) => setMyShiftPreference(dto),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: workforceKeys.shiftPreferences('me') }),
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
