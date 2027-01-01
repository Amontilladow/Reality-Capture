import { useQuery } from '@tanstack/react-query';
import { StatTile } from '../../components/ui/StatTile';
import { nexus, nexusKeys } from '../../lib/api/nexus.api';
import { apiErrorMessage } from '../../lib/api/client';
import { fmtNum, money, moneyShort, Note, Section, Table, useInput, useNexusAction, useCanManageNexus, useCanEditQuantities } from './common';
import { Blank } from './brand';

export default function CostTab({ projectId }: { projectId: string }) {
  const canManage = useCanManageNexus(projectId);
  const canEdit = useCanEditQuantities(projectId);
  const cost = useQuery({ queryKey: nexusKeys.of(projectId, 'cost'), queryFn: () => nexus.cost(projectId), retry: false });
  const executed = useQuery({ queryKey: nexusKeys.of(projectId, 'executed'), queryFn: () => nexus.executed(projectId), retry: false });
  const itemNo = useInput();
  const quantity = useInput();
  const period = useInput(new Date().toISOString().slice(0, 10));
  const add = useNexusAction(projectId, () => nexus.addExecuted(projectId, { itemNo: itemNo.value.trim(), period: period.value, quantity: Number(quantity.value) }),
    () => { quantity.set(''); return 'Entered; it counts once verified.'; });
  const review = useNexusAction(projectId, (v: { id: string; ok: boolean }) => nexus.review(projectId, 'executed', v.id, v.ok), () => 'Review recorded.');
  const download = useNexusAction(projectId, () => nexus.exportCost(projectId));

  if (cost.isError) return <Note>{apiErrorMessage(cost.error)}</Note>;
  const data = cost.data;
  if (!data) return <Blank>Loading…</Blank>;
  if (!data.boq) return <Note>Import a BOQ on the Quantities tab to see costs.</Note>;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 [&_.truncate]:whitespace-normal [&>*:last-child:nth-child(odd)]:col-span-2 sm:[&>*:last-child:nth-child(odd)]:col-span-1 sm:grid-cols-3 lg:grid-cols-5">
        <StatTile size="compact" label={`Contract (${data.boq.currency})`} value={moneyShort(data.totals.contractValue)} />
        <StatTile size="compact" label="Model estimate" value={moneyShort(data.totals.modelValue)} />
        <StatTile size="compact" label="Verified executed" value={moneyShort(data.totals.executedValue)} />
        <StatTile size="compact" label="Model variance" value={moneyShort(data.totals.costVariance)} />
        <StatTile size="compact" label="Remaining to execute" value={moneyShort(data.totals.remainingValue)} />
      </div>
      <Note>Model quantities are an estimate from the IFC model. They are not certified payment quantities. Model variance covers mapped items only.</Note>

      <Section title="Cost by trade" actions={<button type="button" className="btn btn-secondary" disabled={download.isPending} onClick={() => download.mutate(undefined)}>Export measurement (.xlsx)</button>}>
        <Table head={['Trade', 'Contract', 'Model estimate', 'Executed']}>
          {data.trades.map((t) => <tr key={t.trade}><td>{t.trade}</td><td>{money(t.contractValue)}</td><td>{money(t.modelValue)}</td><td>{money(t.executedValue)}</td></tr>)}
        </Table>
      </Section>
      <Section title="Item costs">
        <Table head={['Item', 'Unit', 'Contract qty', 'Model qty', 'Executed qty', 'Qty variance', 'Contract value', 'Model value', 'Executed value', 'Cost variance']}>
          {data.lines.map((l) => (
            <tr key={l.itemNo}>
              <td title={l.description}>{l.itemNo}</td><td>{l.unit}</td><td>{fmtNum(l.contractQty, 3)}</td><td>{fmtNum(l.modelQty, 3)}</td><td>{fmtNum(l.executedQty, 3)}</td>
              <td>{fmtNum(l.quantityVariance, 3)}</td><td>{money(l.contractValue)}</td><td>{money(l.modelValue)}</td><td>{money(l.executedValue)}</td>
              <td className={(l.costVariance ?? 0) > 0 ? 'text-danger' : ''}>{money(l.costVariance)}</td>
            </tr>
          ))}
        </Table>
      </Section>
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Monthly executed value">
          {!data.monthly.length ? <Note>No verified quantities yet.</Note> : (
            <Table head={['Month', 'In month', 'Cumulative']}>{data.monthly.map((m) => <tr key={m.month}><td>{m.month}</td><td>{money(m.value)}</td><td>{money(m.cumulative)}</td></tr>)}</Table>
          )}
        </Section>
        <div className="lg:col-span-2 min-w-0">
          <Section title="Executed quantities">
            {canEdit && (
              <form className="flex flex-wrap items-end gap-2 mb-4" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined); }}>
                <label className="text-xs">BOQ item<input required list="nexus-items" className="field-input w-32" {...itemNo.bind} /></label>
                <datalist id="nexus-items">{data.lines.map((l) => <option key={l.itemNo} value={l.itemNo}>{l.description}</option>)}</datalist>
                <label className="text-xs">Quantity<input required type="number" step="any" className="field-input w-32" {...quantity.bind} /></label>
                <label className="text-xs">Date<input required type="date" className="field-input w-48" {...period.bind} /></label>
                <button type="submit" className="btn btn-secondary" disabled={add.isPending}>Enter</button>
              </form>
            )}
            <Table head={['Item', 'Date', 'Quantity', 'Entered by', 'Status', '']}>
              {executed.data?.map((x) => (
                <tr key={x.id}>
                  <td>{x.itemNo}</td><td>{x.period}</td><td>{fmtNum(x.quantity, 3)}</td><td>{x.createdByName}</td><td>{x.status}{x.reviewedByName ? ` by ${x.reviewedByName}` : ''}</td>
                  <td>{canManage && x.status === 'pending' && (
                    <div className="flex gap-2">
                      <button type="button" className="btn btn-secondary" onClick={() => review.mutate({ id: x.id, ok: true })}>Verify</button>
                      <button type="button" className="btn btn-secondary" onClick={() => review.mutate({ id: x.id, ok: false })}>Reject</button>
                    </div>
                  )}</td>
                </tr>
              ))}
            </Table>
          </Section>
        </div>
      </div>
    </div>
  );
}
