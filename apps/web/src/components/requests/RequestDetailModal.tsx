import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { StatusBadge } from '../ui/Badge';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { confirmDialog } from '../../store/confirm.store';
import { useAuthStore } from '../../store/auth.store';
import {
  cancelRequest, decideRequest, downloadRequestPdf, getSignature, getRequest, getRequestMeta, requestRef, saveHrData, STATUS_LABEL, STATUS_TONE, type RequestDetail, type RequestEmployeeSnapshot, type RequestHrData,
} from '../../lib/api/requests.api';
import { RequestForm } from './RequestForm';
import { RequestBrandHeader } from './RequestBrandHeader';
import { SignatureCard } from './SignatureUpload';
import { RequestPreview } from './RequestPreview';
import { Tabs } from '../ui/Tabs';
import { requestKeys } from '../../lib/query-keys';

const STEP_LABEL = { waiting: 'Waiting', active: 'Needs action', done: 'Done', rejected: 'Rejected', skipped: 'Skipped' } as const;
const when = (s: string | null) => (s ? new Date(s).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
const HR_DATES = [['lastLeaveFrom', 'Last leave from'], ['lastLeaveTo', 'Last leave to'], ['passportExpiry', 'Passport expiry'], ['visaExpiry', 'Visa expiry'], ['labourCardExpiry', 'Labour card expiry']] as const;
const HR_NUMBERS = [['lastLeaveDays', '# of days'], ['delayDays', 'Delay days'], ['entitledDays', 'Entitled days'], ['newBalance', 'New balance']] as const;

export function RequestDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const me = useAuthStore((s) => s.user);
  const [comment, setComment] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState<'details' | 'form'>('details');
  const q = useQuery({ queryKey: requestKeys.detail(id), queryFn: () => getRequest(id) });
  const meta = useQuery({ queryKey: requestKeys.meta(), queryFn: getRequestMeta });
  const refresh = (r: RequestDetail) => { qc.setQueryData(requestKeys.detail(id), r); void qc.invalidateQueries({ queryKey: requestKeys.all() }); };
  const fail = (e: unknown) => setError(apiErrorMessage(e));

  const decide = useMutation({
    mutationFn: (d: 'approve' | 'reject') => decideRequest(id, q.data!.canAct!.stepId, d, { comment, fulfilNotes: notes }),
    onSuccess: (r, d) => { refresh(r); setComment(''); setNotes(''); showToast(d === 'approve' ? 'Done' : 'Request rejected', 'success'); },
    onError: fail,
  });
  const signature = useQuery({ queryKey: requestKeys.signature(), queryFn: getSignature });
  const pdf = useMutation({ mutationFn: () => downloadRequestPdf(q.data!), onError: fail });
  const cancel = useMutation({ mutationFn: () => cancelRequest(id), onSuccess: (r) => { refresh(r); showToast('Request cancelled', 'success'); }, onError: fail });

  const r = q.data;
  if (editing && r && meta.data) {
    const type = meta.data.types.find((t) => t.slug === r.typeSlug);
    if (type) return <RequestForm type={type} meta={meta.data} existing={{ id, data: r.data, projectId: r.projectId }} onClose={() => setEditing(false)} onCreated={() => { setEditing(false); void qc.invalidateQueries({ queryKey: requestKeys.all() }); }} />;
  }

  return (
    <Modal open wide onClose={onClose} title={r ? `${r.typeName} ${requestRef(r)}` : 'Request'}>
      {q.isLoading && <p className="text-sm text-ink-500">Loading…</p>}
      {q.isError && <p className="field-error" role="alert">{apiErrorMessage(q.error)}</p>}
      {r && (
        <div className="space-y-6">
          <RequestBrandHeader />
          <Tabs items={[{ key: 'details', label: 'Details' }, { key: 'form', label: 'Form preview' }]} active={view} onChange={(k) => setView(k as 'details' | 'form')} />
          {view === 'form' && <RequestPreview id={id} version={`${r.status}-${r.events.length}-${r.steps.filter((x) => x.status === 'done').length}`} />}
          <div className={view === 'form' ? 'hidden' : 'space-y-6'}>
          <div className="flex flex-wrap items-center gap-4">
            <StatusBadge tone={STATUS_TONE[r.status]} label={STATUS_LABEL[r.status]} />
            <span className="text-sm text-ink-300" data-testid="requester-name">Requested by {r.requesterFirstName} {r.requesterLastName}{r.projectName ? ` · ${r.projectName}` : ''}</span>
            <span className="text-xs text-ink-500">Submitted {when(r.submittedAt)}</span>
          </div>

          <Details r={r} items={meta.data?.itItems ?? {}} teams={meta.data?.teams ?? {}} />
          {r.typeKind === 'leave' && <HrSection r={r} onSaved={refresh} onError={fail} />}
          {r.fulfilData?.notes && <p className="text-sm"><span className="field-label">IT action taken</span><br />{r.fulfilData.notes}</p>}

          <section>
            <h3 className="field-label">Approval</h3>
            <ol className="space-y-2">
              {r.steps.map((s) => (
                <li key={s.id} className="flex flex-wrap items-baseline gap-2 text-sm">
                  <span className="w-5 text-ink-500">{s.seq}.</span>
                  <span className="font-medium text-ink-100">{s.label}</span>
                  <span className={s.status === 'rejected' ? 'text-danger' : s.status === 'active' ? 'text-warning' : 'text-ink-500'}>{STEP_LABEL[s.status]}</span>
                  {s.actedAt && <span className="text-xs text-ink-500">{s.actedByFirstName} {s.actedByLastName} · {when(s.actedAt)}</span>}
                  {s.comment && <span className="text-xs text-ink-300 basis-full pl-8">“{s.comment}”</span>}
                </li>
              ))}
            </ol>
          </section>

          {r.canAct && (
            <section className="space-y-2 border border-base-600 rounded-lg p-4">
              <h3 className="field-label">Your decision</h3>
              {signature.isSuccess && !signature.data && <div className="border border-base-600 rounded-lg p-4"><SignatureCard compact /></div>}
              {r.canAct.action === 'fulfil' && <textarea className="field-input" rows={2} maxLength={2000} placeholder="Action taken (equipment issued, account created…)" value={notes} onChange={(e) => setNotes(e.target.value)} />}
              <textarea className="field-input" rows={2} maxLength={1000} placeholder="Comment (required if you reject)" value={comment} onChange={(e) => setComment(e.target.value)} />
              <div className="flex gap-2 justify-end">
                <button className="btn-secondary" disabled={decide.isPending} onClick={() => { setError(''); decide.mutate('reject'); }}>Reject</button>
                <button className="btn-primary" disabled={decide.isPending} onClick={() => { setError(''); decide.mutate('approve'); }}>{r.canAct.action === 'fulfil' ? 'Mark as done' : r.canAct.action === 'hr_review' ? 'Confirm HR review' : 'Approve'}</button>
              </div>
              <p className="text-xs text-ink-500">Your saved signature image is recorded with your approval. You can change it under Requests, Settings.</p>
            </section>
          )}

          {error && <p role="alert" className="field-error">{error}</p>}
          <div className="flex flex-wrap gap-2 justify-end">
            <button className="btn-secondary" disabled={pdf.isPending} onClick={() => { setError(''); pdf.mutate(); }}>{pdf.isPending ? 'Preparing…' : 'Download form (PDF)'}</button>
            {r.canEdit && <button className="btn-secondary" onClick={() => setEditing(true)}>Edit</button>}
            {r.requesterId === me?.id && r.status === 'pending' && (
              <button className="btn-ghost text-danger" onClick={async () => { if (await confirmDialog({ title: 'Cancel this request?', message: 'Approvers will no longer see it.' })) cancel.mutate(); }}>Cancel request</button>
            )}
          </div>

          <details className="text-xs text-ink-500">
            <summary className="cursor-pointer">History</summary>
            <ul className="mt-2 space-y-2">{r.events.map((e, i) => <li key={i}>{when(e.createdAt)} · {e.firstName} {e.lastName} · {e.action.replace('_', ' ')}</li>)}</ul>
          </details>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Row({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined || value === '') return null;
  return <div className="grid grid-cols-3 gap-2 text-sm"><dt className="text-ink-500">{label}</dt><dd className="col-span-2 text-ink-100">{String(value)}</dd></div>;
}

function Details({ r, items, teams }: { r: RequestDetail; items: Record<string, { group: string; label: string }>; teams: Record<string, string> }) {
  const d = r.data; const e: Partial<RequestEmployeeSnapshot> = d.employee ?? {};
  return (
    <dl className="space-y-2">
      <Row label="Employee" value={e.name} /><Row label="Employee no." value={e.employeeNo} /><Row label="Designation" value={e.designation ?? e.trade} />
      <Row label="Department" value={e.department} /><Row label="Join date" value={e.joinDate} />
      {r.typeKind === 'leave' && (<>
        <Row label="Type of leave" value={d.leaveType} /><Row label="From" value={d.from} /><Row label="To" value={d.to} /><Row label="Total days" value={d.totalDays} />
        <Row label="Replacement" value={d.replacementRequired ? d.replacementName || 'Required' : 'Not required'} /><Row label="Contact" value={d.overseasContact} />
        <Row label="Email" value={d.overseasEmail} /><Row label="Address" value={d.overseasAddress} /><Row label="Remarks" value={d.remarks} />
      </>)}
      {r.typeKind === 'it' && (<>
        <Row label="Responsible team" value={d.team ? (teams[d.team] ?? d.team) : ''} /><Row label="Reason" value={d.reason} />
        <Row label="Items" value={(d.items ?? []).map((k: string) => items[k]?.label ?? k).join(', ')} />
        <Row label="Other software" value={d.otherSoftware} /><Row label="Software purpose" value={d.softwarePurpose} />
        <Row label="Other hardware" value={d.otherHardware} /><Row label="Hardware purpose" value={d.hardwarePurpose} />
      </>)}
      {r.typeKind === 'generic' && r.fields.map((f) => <Row key={f.key} label={f.label} value={typeof d[f.key] === 'boolean' ? (d[f.key] ? 'Yes' : 'No') : d[f.key]} />)}
    </dl>
  );
}

function HrSection({ r, onSaved, onError }: { r: RequestDetail; onSaved: (r: RequestDetail) => void; onError: (e: unknown) => void }) {
  const [hr, setHr] = useState<RequestHrData>(r.hrData ?? {});
  useEffect(() => setHr(r.hrData ?? {}), [r.hrData]);
  const save = useMutation({ mutationFn: () => saveHrData(r.id, hr), onSuccess: (x) => { onSaved(x); showToast('HR details saved', 'success'); }, onError });
  const has = Object.values(r.hrData ?? {}).some((v) => v !== null && v !== '');
  if (!r.canEditHr && !has) return null;
  const set = (k: string, v: unknown) => setHr((h) => ({ ...h, [k]: v === '' ? null : v }));
  if (!r.canEditHr) {
    return (
      <section><h3 className="field-label">HR department</h3>
        <dl className="space-y-2">
          {HR_DATES.map(([k, l]) => <Row key={k} label={l} value={r.hrData[k]} />)}{HR_NUMBERS.map(([k, l]) => <Row key={k} label={l} value={r.hrData[k]} />)}
          <Row label="Eligible for ticket" value={r.hrData.ticketEligible === null || r.hrData.ticketEligible === undefined ? '' : r.hrData.ticketEligible ? 'Yes' : 'No'} /><Row label="Comments" value={r.hrData.comments} />
        </dl>
      </section>
    );
  }
  return (
    <section className="space-y-2 border border-base-600 rounded-lg p-4">
      <h3 className="field-label">HR department use</h3>
      <div className="grid grid-cols-2 gap-4">
        {HR_DATES.map(([k, l]) => <label key={k} className="block"><span className="field-label">{l}</span><input type="date" className="field-input" value={hr[k] ?? ''} onChange={(e) => set(k, e.target.value)} /></label>)}
        {HR_NUMBERS.map(([k, l]) => <label key={k} className="block"><span className="field-label">{l}</span><input type="number" className="field-input" value={hr[k] ?? ''} onChange={(e) => set(k, e.target.value === '' ? '' : Number(e.target.value))} /></label>)}
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={hr.ticketEligible === true} onChange={(e) => set('ticketEligible', e.target.checked)} /> Eligible for ticket</label>
      <textarea className="field-input" rows={2} maxLength={2000} placeholder="Comments" value={hr.comments ?? ''} onChange={(e) => set('comments', e.target.value)} />
      <div className="flex justify-end"><button className="btn-secondary" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save HR details'}</button></div>
    </section>
  );
}
