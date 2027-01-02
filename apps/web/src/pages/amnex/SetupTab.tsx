import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { RiskMatrix } from '@engineeringos/types';
import { amnexApi, type AmnexManHours } from '../../lib/api/amnex.api';
import { Input, SelectField } from '../../components/ui/Field';
import { Note, Risk, Section, useAmnexAction, useRecords, type TabProps } from './common';

function ManHours({ projectId, options }: TabProps) {
  const q = useRecords<AmnexManHours[]>(projectId, '/man-hours');
  const [form, setForm] = useState({ month: new Date().toISOString().slice(0, 7), contractorId: '', hours: '' });
  const save = useAmnexAction(projectId, () => amnexApi.put(projectId, '/man-hours', { month: form.month, contractorId: form.contractorId || null, hours: Number(form.hours) }),
    'Man-hours saved.', () => setForm((f) => ({ ...f, hours: '' })));
  return (
    <Section title="Man-hours">
      <Note>The incident rates are worked out from these. Enter the whole-project total for each month; contractor figures are used when the command centre is filtered to that contractor.</Note>
      {options.access.manage && (
        <div className="grid gap-4 sm:grid-cols-4 sm:items-end mt-4">
          <Input label="Month" type="month" value={form.month} onChange={(e) => setForm({ ...form, month: e.target.value })} />
          <SelectField label="For" value={form.contractorId} onChange={(e) => setForm({ ...form, contractorId: e.target.value })}>
            <option value="">Whole project total</option>
            {options.contractors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </SelectField>
          <Input label="Hours worked (0 removes)" type="number" min={0} value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />
          <button type="button" className="btn btn-primary" disabled={!form.month || form.hours === '' || save.isPending} onClick={() => save.mutate(undefined)}>Save hours</button>
        </div>
      )}
      <ul className="divide-y divide-base-600/60 text-sm mt-4">
        {q.data?.map((h) => (
          <li key={`${h.month}:${h.contractorId}`} className="flex justify-between gap-4 py-2 tabular-nums">
            <span>{h.month} · {h.contractorName ?? 'Whole project'}</span><span>{h.hours.toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Matrix({ projectId, options }: TabProps) {
  const [m, setM] = useState<RiskMatrix>(options.matrix);
  const manage = options.access.manage;
  const save = useAmnexAction(projectId, () => amnexApi.put(projectId, '/matrix', m), 'Risk matrix saved.');
  const name = (key: 'likelihood' | 'severity', i: number, v: string) => setM({ ...m, [key]: m[key].map((x, n) => (n === i ? v : x)) });
  return (
    <Section title="Risk matrix">
      <div className="grid gap-4 sm:grid-cols-2">
        {(['likelihood', 'severity'] as const).map((key) => (
          <div key={key} className="space-y-2">
            {m[key].map((v, i) => <Input key={i} label={`${key === 'likelihood' ? 'Likelihood' : 'Severity'} ${i + 1}`} value={v} disabled={!manage} onChange={(e) => name(key, i, e.target.value)} />)}
          </div>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-3 mt-4">
        {(['medium', 'high', 'critical'] as const).map((band) => (
          <Input key={band} label={`${band[0].toUpperCase()}${band.slice(1)} from score`} type="number" min={2} max={25} value={m[band]} disabled={!manage}
            onChange={(e) => setM({ ...m, [band]: Number(e.target.value) })} />
        ))}
      </div>
      <div tabIndex={0} className="overflow-x-auto mt-4">
        <table className="text-xs">
          <caption className="text-left text-ink-500 mb-2">Likelihood down, severity across</caption>
          <tbody>
            {[5, 4, 3, 2, 1].map((l) => (
              <tr key={l}>
                <th scope="row" className="px-2 py-2 text-left font-normal text-ink-500">{l}</th>
                {[1, 2, 3, 4, 5].map((s) => <td key={s} className="p-2"><Risk likelihood={l} severity={s} matrix={m} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {manage && <button type="button" className="btn btn-primary mt-4" disabled={save.isPending} onClick={() => save.mutate(undefined)}>Save matrix</button>}
    </Section>
  );
}

export default function SetupTab(props: TabProps) {
  return (
    <div className="space-y-4">
      <ManHours {...props} />
      <Matrix {...props} />
      <Section title="HSE documents">
        <Note>Policies, method statements, emergency plans and certificates live in the project’s <Link className="text-blueprint underline" to={`/projects/${props.projectId}/documents`}>Documents Hub</Link>, with its versions, approvals and permissions.</Note>
      </Section>
    </div>
  );
}
