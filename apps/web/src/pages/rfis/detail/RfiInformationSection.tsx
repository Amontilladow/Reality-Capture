import { RFI_DISCIPLINE_LABELS, DRAWING_UPDATE_STATUS_LABELS } from '@engineeringos/types';
import { AnimatedButton } from '../../../components/ui/AnimatedIcon';
import aSave from 'react-useanimations/lib/save';
import type { RfiListItem } from '../../../lib/api/rfis.api';
import type { ProjectMember } from '../../../lib/api/projects.api';
import { RFI_PRIORITY_LABELS } from '../../../lib/constants/rfi-constants';
import { formatDeadline, formatDateTime } from '../../../lib/constants/issue-constants';
import type { useRfiImpactDraft } from '../../../lib/rfi-impact-draft';
import { Listbox } from '../../../components/ui/Listbox';
import { InfoRow, ImpactSummary, ImpactEditor } from './RfiDetailFields';

type ImpactDraft = ReturnType<typeof useRfiImpactDraft>;

/** RFI facts plus the cost/time/drawing impact, editable for the creator or a manage_rfis holder. */
export function RfiInformationSection({ rfi, draft, setField, members, canEdit, onSave, saving }: {
  rfi: RfiListItem;
  draft: ImpactDraft['draft'];
  setField: ImpactDraft['setField'];
  members: ProjectMember[];
  canEdit: boolean;
  onSave: () => void;
  saving: boolean;
}) {
  return (
    <section className="panel tick-frame p-6">
      <div className="flex items-center justify-between mb-4">
        <div className="field-label !mb-0">RFI information</div>
        {canEdit && (
          <AnimatedButton animation={aSave}
            onClick={onSave}
            disabled={saving}
            className="btn-secondary !px-4 !py-2 "
          >
            {saving ? 'Saving…' : 'Save'}
          </AnimatedButton>
        )}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-2 gap-x-6 gap-y-4 text-sm">
        <InfoRow label="RFI number" value={rfi.rfiNumber ?? '—'} mono />
        <InfoRow label="Discipline" value={rfi.discipline ? RFI_DISCIPLINE_LABELS[rfi.discipline] : '—'} />
        <InfoRow label="Priority" value={RFI_PRIORITY_LABELS[rfi.priority]} />
        <InfoRow label="Raised by" value={rfi.createdByName ?? '—'} />
        <InfoRow label="Assigned to" value={rfi.assignedToName ?? 'Unassigned'} />
        <InfoRow label="Due date" value={formatDeadline(rfi.dueDate)} />
        <InfoRow label="Created" value={formatDateTime(rfi.createdAt)} />
        {rfi.answeredAt && <InfoRow label="Answered" value={formatDateTime(rfi.answeredAt)} />}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-1 gap-4 mt-4 pt-4 border-t border-ink-100/10">
        {canEdit ? (
          <>
            <ImpactEditor
              title="Cost impact"
              level={draft.costImpactLevel}
              onLevelChange={(value) => setField('costImpactLevel', value)}
              amount={draft.costImpactAmount}
              onAmountChange={(value) => setField('costImpactAmount', value)}
              currency={draft.costImpactCurrency}
              onCurrencyChange={(value) => setField('costImpactCurrency', value)}
              description={draft.costImpactDescription}
              onDescriptionChange={(value) => setField('costImpactDescription', value)}
            />
            <ImpactEditor
              title="Time impact"
              level={draft.timeImpactLevel}
              onLevelChange={(value) => setField('timeImpactLevel', value)}
              days={draft.timeImpactDays}
              onDaysChange={(value) => setField('timeImpactDays', value)}
              description={draft.timeImpactDescription}
              onDescriptionChange={(value) => setField('timeImpactDescription', value)}
            />
            <div>
              <ImpactEditor
                title="Drawing/model updated"
                level={draft.drawingImpactLevel}
                onLevelChange={(value) => setField('drawingImpactLevel', value)}
                description={draft.drawingImpactDescription}
                onDescriptionChange={(value) => setField('drawingImpactDescription', value)}
                labels={DRAWING_UPDATE_STATUS_LABELS}
              />
              {/* Only meaningfully shown once level isn't 'no', per the
                  ticket; defaults to whoever assigned_to is already set
                  to the first time impact is raised, editable from there. */}
              {draft.drawingImpactLevel !== 'no' && (
                <div className="mt-2">
                  <div className="text-xs text-ink-500 mb-2">Drawing update owner</div>
                  <Listbox aria-label="Drawing update owner"
                    className="field-input !py-2 text-xs w-full"
                    value={draft.drawingUpdateOwnerId}
                    onChange={(e) => setField('drawingUpdateOwnerId', e.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
                    ))}
                  </Listbox>
                </div>
              )}
            </div>
          </>
        ) : (
          <>
            <ImpactSummary
              title="Cost impact"
              level={rfi.costImpactLevel}
              amount={rfi.costImpactAmount}
              currency={rfi.costImpactCurrency}
              description={rfi.costImpactDescription}
            />
            <ImpactSummary
              title="Time impact"
              level={rfi.timeImpactLevel}
              days={rfi.timeImpactDays}
              description={rfi.timeImpactDescription}
            />
            <div>
              <ImpactSummary
                title="Drawing/model updated"
                level={rfi.drawingImpactLevel}
                description={rfi.drawingImpactDescription}
                labels={DRAWING_UPDATE_STATUS_LABELS}
              />
              {(rfi.drawingImpactLevel ?? 'no') !== 'no' && (
                <div className="mt-2 text-xs text-ink-500">
                  Owner: <span className="text-ink-100">{rfi.drawingUpdateOwnerName ?? rfi.assignedToName ?? 'Unassigned'}</span>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <details className="mt-4 pt-4 border-t border-ink-100/10"
        open={[rfi.timeConsumedHours, rfi.delayDaysToDate, rfi.costIncurred, rfi.costIncurredNote].some((v) => v != null && v !== '')}>
        <summary className="field-label cursor-pointer">Consumed to date (actual)</summary>
        {canEdit ? (
          <div className="grid grid-cols-2 gap-4">
            {([
              ['timeConsumedHours', 'Man-hours spent'],
              ['delayDaysToDate', 'Days of delay'],
              ['costIncurred', 'Cost incurred'],
            ] as const).map(([key, label]) => (
              <label key={key} className="text-xs text-ink-500">
                {label}
                <input type="number" min="0" inputMode="decimal" className="field-input !py-2 text-sm w-full mt-2"
                  value={draft[key]} onChange={(e) => setField(key, e.target.value)} />
              </label>
            ))}
            <label className="text-xs text-ink-500 col-span-2">
              Breakdown (labour, material, equipment, rework)
              <textarea className="field-input text-sm w-full mt-2" rows={2}
                value={draft.costIncurredNote} onChange={(e) => setField('costIncurredNote', e.target.value)} />
            </label>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 text-sm">
            <InfoRow label="Man-hours spent" value={rfi.timeConsumedHours != null ? String(Number(rfi.timeConsumedHours)) : '—'} />
            <InfoRow label="Days of delay" value={rfi.delayDaysToDate != null ? String(rfi.delayDaysToDate) : '—'} />
            <InfoRow label="Cost incurred" value={rfi.costIncurred != null ? `${rfi.costImpactCurrency ?? ''} ${Number(rfi.costIncurred)}`.trim() : '—'} />
            {rfi.costIncurredNote && <InfoRow label="Breakdown" value={rfi.costIncurredNote} />}
          </div>
        )}
      </details>
    </section>
  );
}
