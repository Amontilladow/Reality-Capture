// BOQ register, measurement rules, element review and QS adjustments.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { NexusCostLine } from '@engineeringos/types';
import StageShares from './StageShares';
import { nexus, nexusKeys } from '../../lib/api/nexus.api';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import { FileButton, fmtDate, fmtNum, money, Note, Pager, Section, Table, useInput, useNexusAction, useCanManageNexus, useCanEditQuantities } from './common';
import { Listbox } from '../../components/ui/Listbox';

const PAGE = 100;

function ItemPanel({ projectId, line }: { projectId: string; line: NexusCostLine }) {
  const canEdit = useCanEditQuantities(projectId);
  const elements = useQuery({ queryKey: nexusKeys.of(projectId, 'item', line.itemNo), queryFn: () => nexus.itemElements(projectId, line.itemNo) });
  const name = useInput(line.rule?.quantityName ?? '');
  // Until a rule is saved, the item measures whatever its elements were mapped with.
  const property = name.value || elements.data?.[0]?.quantityName || 'NetVolume';
  const factor = useInput(String(line.rule?.factor ?? 1));
  const deduction = useInput(String(line.rule?.deduction ?? 0));
  const addition = useInput(String(line.rule?.addition ?? 0));
  const stage = useInput(line.rule?.stage ?? '');
  const lists = useQuery({ queryKey: nexusKeys.of(projectId, 'stage-shares'), queryFn: () => nexus.stageGroups(projectId), retry: false });
  const stageNames = new Map((lists.data ?? []).flatMap((g) => g.stages.map((s) => [s.key, s.label] as const)));
  const [adjusting, setAdjusting] = useState('');
  const value = useInput();
  const reason = useInput();
  const rule = useNexusAction(projectId, () => nexus.setRule(projectId, {
    itemNo: line.itemNo, quantityName: property.trim(), factor: Number(factor.value), deduction: Number(deduction.value), addition: Number(addition.value),
    stage: stage.value || undefined,
  }), (r) => (r.remapped ? `Measurement rule saved; ${r.remapped} mapping(s) now use ${property}.` : 'Measurement rule saved.'));
  const adjust = useNexusAction(projectId, () => nexus.addAdjustment(projectId, { itemNo: line.itemNo, linkId: adjusting, adjustedQty: Number(value.value), reason: reason.value.trim() }),
    () => { setAdjusting(''); return 'Adjustment submitted for approval.'; });
  return (
    <Section title={`Item ${line.itemNo}: ${line.description}`}>
      {canEdit && (
        <form className="flex flex-wrap items-end gap-2 mb-4" onSubmit={(e) => { e.preventDefault(); rule.mutate(undefined); }}>
          <label className="text-xs">Quantity property<input className="field-input w-full sm:w-48" {...name.bind} value={name.value || property} /></label>
          <label className="text-xs">Factor<input required type="number" step="any" min="0.000000001" className="field-input w-full sm:w-32" {...factor.bind} /></label>
          <label className="text-xs">Deduction<input required type="number" step="any" min="0" className="field-input w-full sm:w-32" {...deduction.bind} /></label>
          <label className="text-xs">Addition<input required type="number" step="any" min="0" className="field-input w-full sm:w-32" {...addition.bind} /></label>
          <label className="text-xs">Item is paid for
            <Listbox aria-label="Item is paid for" className="field-input w-full sm:w-48" {...stage.bind}>
              <option value="">All stages, by share</option>
              {[...stageNames].map(([key, label]) => <option key={key} value={key}>{label} only</option>)}
            </Listbox>
          </label>
          <button type="submit" className="btn btn-secondary" disabled={rule.isPending}>Save rule</button>
        </form>
      )}
      <Note>Measured quantity = element quantities × factor − deduction + addition. IFC quantities are never changed.</Note>
      {elements.isError ? <Note>{apiErrorMessage(elements.error)}</Note> : !elements.data?.length ? <Note>No elements are mapped. Map them on the BIM and 4D tab.</Note> : (
        <Table head={['Model', 'Type', 'Level', 'GlobalId', 'Property', 'IFC quantity', 'Measured', 'Status', '']}>
          {elements.data.slice(0, 500).map((e) => (
            <tr key={e.linkId}>
              <td>{e.modelName}</td><td>{e.ifcType ?? '—'}</td><td>{e.storey ?? '—'}</td><td className="break-all">{e.ifcGuid}</td><td>{e.quantityName}</td>
              <td>{fmtNum(e.value, 3)} {e.unit ?? ''}</td><td>{fmtNum(e.measured, 3)}</td><td>{e.state.replace('_', ' ')}</td>
              <td>{adjusting === e.linkId ? (
                <form className="flex flex-wrap gap-2" onSubmit={(ev) => { ev.preventDefault(); adjust.mutate(undefined); }}>
                  <input required type="number" step="any" min="0" aria-label="Adjusted quantity" placeholder="New quantity" className="field-input w-full sm:w-32" {...value.bind} />
                  <input required minLength={3} aria-label="Reason" placeholder="Reason" className="field-input w-full sm:w-48" {...reason.bind} />
                  <button type="submit" className="btn btn-secondary" disabled={adjust.isPending}>Submit</button>
                </form>
              ) : canEdit && e.value !== null && <button type="button" className="underline" onClick={() => { setAdjusting(e.linkId); value.set(String(e.measured)); reason.set(''); }}>Adjust</button>}</td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}

export default function QsTab({ projectId }: { projectId: string }) {
  const canManage = useCanManageNexus(projectId);
  const canEdit = useCanEditQuantities(projectId);
  const revisions = useQuery({ queryKey: nexusKeys.of(projectId, 'boq'), queryFn: () => nexus.boqRevisions(projectId), retry: false });
  const cost = useQuery({ queryKey: nexusKeys.of(projectId, 'cost'), queryFn: () => nexus.cost(projectId), retry: false });
  const adjustments = useQuery({ queryKey: nexusKeys.of(projectId, 'adjustments'), queryFn: () => nexus.adjustments(projectId), retry: false });
  const currency = useInput('AED');
  const search = useInput();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState('');
  const importBoq = useNexusAction(projectId, (f: File) => nexus.importBoq(projectId, f, currency.value),
    (r) => `BOQ revision ${r.revisionNo} imported: ${r.items} items.${r.warnings.length ? ` ${r.warnings.length} warnings.` : ''}`);
  const approve = useNexusAction(projectId, (id: string) => nexus.approveBoq(projectId, id), () => 'BOQ revision approved.');
  const review = useNexusAction(projectId, (v: { id: string; ok: boolean }) => nexus.review(projectId, 'adjustments', v.id, v.ok), () => 'Review recorded.');

  if (revisions.isError) return <Note>{apiErrorMessage(revisions.error)}</Note>;
  const term = search.value.trim().toLowerCase();
  const lines = (cost.data?.lines ?? []).filter((l) => !term || `${l.itemNo} ${l.description} ${l.trade ?? ''} ${l.section ?? ''}`.toLowerCase().includes(term));
  const openLine = cost.data?.lines.find((l) => l.itemNo === open);

  return (
    <div className="space-y-4">
      <Section title="BOQ revisions" actions={(
        <>
          {canEdit && (
            <input aria-label="Currency" maxLength={3} className="field-input w-24" {...currency.bind} />
          )}
          {canEdit && (
            <FileButton label="Import BOQ (.xlsx)" accept=".xlsx" busy={importBoq.isPending} onFile={(f) => importBoq.mutate(f)} />
          )}
        </>
      )}>
        {!revisions.data?.length ? <Note>Import an Excel BOQ with columns Item, Description, Unit, Qty and Rate.</Note> : (
          <Table head={['Revision', 'File', 'Items', 'Total', 'Status', '']}>
            {revisions.data.map((r) => (
              <tr key={r.id}>
                <td>R{r.revisionNo}{cost.data?.boq?.id === r.id ? ' (contract)' : ''}</td><td>{r.fileName}{r.warnings.map((w) => <div key={w} className="text-xs text-warn">{w}</div>)}</td>
                <td>{r.itemCount}</td><td>{r.currency} {money(r.total)}</td><td>{r.status}</td>
                <td>{canManage && r.status === 'draft' && <button type="button" className="btn btn-secondary" onClick={async () => { if (await confirmDialog(`Approve BOQ revision ${r.revisionNo} as the contract BOQ?`)) approve.mutate(r.id); }}>Approve</button>}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {cost.data?.boq && (
        <Section title="BOQ register" actions={<input aria-label="Search BOQ" placeholder="Item, description or trade" className="field-input w-full sm:w-64" value={search.value} onChange={(e) => { search.set(e.target.value); setPage(1); }} />}>
          <Table head={['Item', 'Description', 'Trade', 'Unit', 'Contract qty', 'Rate', 'Amount', 'Model qty', 'Elements', 'Attention']}>
            {lines.slice((page - 1) * PAGE, page * PAGE).map((l) => (
              <tr key={l.itemNo} className={l.itemNo === open ? 'bg-blueprint/10' : ''}>
                <td><button type="button" className="font-semibold underline" onClick={() => setOpen(l.itemNo)}>{l.itemNo}</button></td>
                <td>{l.description}</td><td>{l.trade ?? l.section ?? '—'}</td><td>{l.unit}</td><td>{fmtNum(l.contractQty, 3)}</td><td>{money(l.rate)}</td><td>{money(l.contractValue)}</td>
                <td>{fmtNum(l.modelQty, 3)}</td><td>{l.elementCount || <span className="text-ink-500">Unmapped</span>}</td>
                <td className="text-warn">{[l.exceptions && `${l.exceptions} to check`, l.pendingAdjustments && `${l.pendingAdjustments} under review`, l.unitWarning, l.modelsWarning].filter(Boolean).join('. ')}</td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pages={Math.ceil(lines.length / PAGE)} onPage={setPage} />
        </Section>
      )}

      {openLine && <ItemPanel key={openLine.itemNo} projectId={projectId} line={openLine} />}

      <StageShares projectId={projectId} />

      <Section title="QS adjustments">
        {!adjustments.data?.length ? <Note>None.</Note> : (
          <Table head={['Item', 'GlobalId', 'IFC quantity', 'Adjusted', 'Change', 'Reason', 'Entered', 'Status', '']}>
            {adjustments.data.map((a) => (
              <tr key={a.id}>
                <td>{a.itemNo}</td><td className="break-all">{a.ifcGuid}</td><td>{fmtNum(a.originalQty, 3)}</td><td>{fmtNum(a.adjustedQty, 3)}</td><td>{fmtNum(a.adjustedQty - a.originalQty, 3)}</td>
                <td>{a.reason}</td><td>{a.createdByName}<div className="text-xs text-ink-500">{fmtDate(a.createdAt)}</div></td>
                <td>{a.status}{a.reviewedByName && <div className="text-xs text-ink-500">{a.reviewedByName}</div>}</td>
                <td>{canManage && a.status === 'pending' && (
                  <div className="flex gap-2">
                    <button type="button" className="btn btn-secondary" onClick={() => review.mutate({ id: a.id, ok: true })}>Approve</button>
                    <button type="button" className="btn btn-secondary" onClick={() => review.mutate({ id: a.id, ok: false })}>Reject</button>
                  </div>
                )}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </div>
  );
}
