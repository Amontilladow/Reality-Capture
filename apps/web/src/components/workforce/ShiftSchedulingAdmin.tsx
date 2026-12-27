import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { assignShift, getCompanyShifts } from '../../lib/api/workforce.api';
import { listUsers } from '../../lib/api/users.api';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../ui/Listbox';
import { userKeys, workforceKeys } from '../../lib/query-keys';

// Company-admin-only: assign shifts and see the company-wide schedule for
// the next two weeks (SchedulingService's own default lookahead window --
// no date picker in this minimal MVP, same "not an HRIS" scope as
// ReportingLinesAdmin's plain table).
export function ShiftSchedulingAdmin() {
  const queryClient = useQueryClient();
  const usersQuery = useQuery({ queryKey: userKeys.all(), queryFn: listUsers });
  const shiftsQuery = useQuery({ queryKey: workforceKeys.shifts('company'), queryFn: () => getCompanyShifts() });

  const [form, setForm] = useState({ userId: '', shiftDate: '', startTime: '', endTime: '' });

  const assignMutation = useMutation({
    mutationFn: (dto: Parameters<typeof assignShift>[0]) => assignShift(dto),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: workforceKeys.shifts('company') });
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
