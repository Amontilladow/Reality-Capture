import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { RfiPriority, RfiDiscipline, RfiImpactLevel, ProjectOrganizationSlot } from '@engineeringos/types';
import {
  RFI_DISCIPLINES, RFI_DISCIPLINE_LABELS, RFI_IMPACT_LEVELS, RFI_IMPACT_LEVEL_LABELS, DRAWING_UPDATE_STATUS_LABELS,
} from '@engineeringos/types';
import { Modal } from '../ui/Modal';
import { HelpLink } from '../help/HelpLink';
import { RichTextEditor, isRichTextEmpty } from '../ui/RichTextEditor';
import { createRfi, uploadRfiAttachment } from '../../lib/api/rfis.api';
import type { ProjectMember } from '../../lib/api/projects.api';
import { RFI_PRIORITIES, RFI_PRIORITY_LABELS } from '../../lib/constants/rfi-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../ui/Listbox';
import { TakePhotoButton } from '../ui/TakePhotoButton';
import { rfiKeys } from '../../lib/query-keys';

export function RfiFormModal({
  open, onClose, projectId, members, initialValues, raisedByOrganizationSlot,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  members: ProjectMember[];
  // Pre-fills a brand-new (never submitted) RFI, e.g. from an AI-generated
  // draft; the user still edits and submits through this exact same form
  // and createRfi() call, nothing about the write path changes.
  initialValues?: { subject?: string; question?: string; discipline?: RfiDiscipline; priority?: RfiPriority };
  // Set by RfisPage's Subcontractor's-RFIs window: the server re-derives
  // and overrides this from the caller's actual project role regardless
  // (see RfisService.create()), so this is purely which window the new RFI
  // should land in for a non-subcontractor raising it on someone's behalf;
  // omitted (undefined) on the Main Contractor window, same as before this
  // field existed.
  raisedByOrganizationSlot?: ProjectOrganizationSlot;
}) {
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState('');
  const [question, setQuestion] = useState('');
  const [priority, setPriority] = useState<RfiPriority>('medium');
  const [discipline, setDiscipline] = useState<RfiDiscipline | ''>('');
  const [disciplineOther, setDisciplineOther] = useState('');

  // 4-state cost/time impact (Phase 1 backend shape): replaces the plain
  // checkboxes. 'yes'/'potential'/'tbd' all reveal the detail fields per the
  // original spec's field rules; only 'no' hides them.
  const [costImpactLevel, setCostImpactLevel] = useState<RfiImpactLevel>('no');
  const [costImpactAmount, setCostImpactAmount] = useState('');
  const [costImpactCurrency, setCostImpactCurrency] = useState('');
  const [costImpactDescription, setCostImpactDescription] = useState('');

  const [timeImpactLevel, setTimeImpactLevel] = useState<RfiImpactLevel>('no');
  const [timeImpactDays, setTimeImpactDays] = useState('');
  const [timeImpactDescription, setTimeImpactDescription] = useState('');

  // Third impact field: same 4-state shape, no amount/currency-or-days
  // companion, just level + description + an owner for the follow-up.
  const [drawingImpactLevel, setDrawingImpactLevel] = useState<RfiImpactLevel>('no');
  const [drawingImpactDescription, setDrawingImpactDescription] = useState('');
  // Defaults to whoever assignedTo is already set to once impact is raised
  // above 'no'; see the effect below; but stays freely editable from
  // there, per the ticket ("defaulting to whoever assigned_to is already
  // set to, editable").
  const [drawingUpdateOwnerId, setDrawingUpdateOwnerId] = useState('');

  const [assignedTo, setAssignedTo] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState('');

  // Staged client-side until the RFI exists: attachments.upload-url needs
  // a real rfiId (see rfis.api.ts's uploadRfiAttachment), so these upload
  // one by one, as 'query' attachments, right after createRfi() succeeds
  // below, same presigned-PUT flow RfiDetailPage's own attachment section
  // and UploadRfiModal's single response-file field already use.
  const [files, setFiles] = useState<File[]>([]);

  function reset() {
    setSubject(''); setQuestion(''); setPriority('medium');
    setDiscipline(''); setDisciplineOther('');
    setCostImpactLevel('no'); setCostImpactAmount(''); setCostImpactCurrency(''); setCostImpactDescription('');
    setTimeImpactLevel('no'); setTimeImpactDays(''); setTimeImpactDescription('');
    setDrawingImpactLevel('no'); setDrawingImpactDescription(''); setDrawingUpdateOwnerId('');
    setAssignedTo(''); setDueDate(''); setFiles([]); setError('');
  }

  useEffect(() => {
    if (!open || !initialValues) return;
    if (initialValues.subject !== undefined) setSubject(initialValues.subject);
    if (initialValues.question !== undefined) setQuestion(initialValues.question);
    if (initialValues.discipline !== undefined) setDiscipline(initialValues.discipline);
    if (initialValues.priority !== undefined) setPriority(initialValues.priority);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-apply when the modal is (re)opened, not on every initialValues identity change
  }, [open]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!subject.trim()) throw new Error('Subject is required.');
      if (isRichTextEmpty(question)) throw new Error('Question is required.');
      if (!discipline) throw new Error('Discipline is required.');
      if (discipline === 'other' && !disciplineOther.trim()) throw new Error('Please specify the discipline.');
      const rfi = await createRfi(projectId, {
        subject: subject.trim(),
        question,
        priority,
        discipline,
        disciplineOther: discipline === 'other' ? disciplineOther.trim() : undefined,
        costImpactLevel,
        costImpactAmount: costImpactLevel !== 'no' && costImpactAmount ? Number(costImpactAmount) : undefined,
        costImpactCurrency: costImpactLevel !== 'no' ? costImpactCurrency.trim() || undefined : undefined,
        costImpactDescription: costImpactLevel !== 'no' ? costImpactDescription.trim() || undefined : undefined,
        timeImpactLevel,
        timeImpactDays: timeImpactLevel !== 'no' && timeImpactDays ? Number(timeImpactDays) : undefined,
        timeImpactDescription: timeImpactLevel !== 'no' ? timeImpactDescription.trim() || undefined : undefined,
        drawingImpactLevel,
        drawingImpactDescription: drawingImpactLevel !== 'no' ? drawingImpactDescription.trim() || undefined : undefined,
        drawingUpdateOwnerId: drawingImpactLevel !== 'no' ? drawingUpdateOwnerId || undefined : undefined,
        assignedTo: assignedTo || undefined,
        dueDate: dueDate ? new Date(dueDate).toISOString() : undefined,
        raisedByOrganizationSlot,
      });
      for (const file of files) {
        await uploadRfiAttachment(projectId, rfi.id, file, { kind: 'query' });
      }
      return rfi;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: rfiKeys.all(projectId) });
      queryClient.invalidateQueries({ queryKey: rfiKeys.summary(projectId) });
      reset();
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err)),
  });

  function handleClose() {
    reset();
    onClose();
  }

  return (
    <Modal open={open} onClose={handleClose} title="New RFI">
      <div className="space-y-4">
        <div className="flex items-center justify-between -mt-2">
          {raisedByOrganizationSlot === 'subcontractor' ? (
            <span className="badge bg-blueprint/15 text-blueprint">Raising as: Subcontractor</span>
          ) : <span />}
          <HelpLink slug="creating-an-rfi" label="How to fill out an RFI" />
        </div>
        {error && <p className="field-error">{error}</p>}

        <div>
          <label className="field-label" htmlFor="subject">Subject *</label>
          <input id="subject" className="field-input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="What is this RFI about?" />
        </div>

        <div>
          <div className="field-label">Question *</div>
          <RichTextEditor value={question} onChange={setQuestion} placeholder="Describe the question that needs a formal answer…" />
        </div>

        <div>
          <div className="field-label mb-2">Attachments</div>
          {files.length > 0 && (
            <ul className="mb-2 space-y-2">
              {files.map((file, i) => (
                <li key={`${file.name}-${i}`} className="flex items-center justify-between text-xs text-ink-300">
                  <span>{file.name}</span>
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((_, idx) => idx !== i))}
                    disabled={mutation.isPending}
                    className="text-danger hover:text-danger/80"
                    title="Remove"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label className="btn-secondary !px-4 !py-2 cursor-pointer inline-block">
            + Add attachment
            <input
              type="file"
              multiple
              className="hidden"
              disabled={mutation.isPending}
              onChange={(e) => {
                const selected = Array.from(e.target.files ?? []);
                if (selected.length) setFiles((prev) => [...prev, ...selected]);
                e.target.value = '';
              }}
            />
          </label>
          <TakePhotoButton
            className="btn-secondary !px-4 !py-2 ml-2"
            disabled={mutation.isPending}
            onPhoto={(file) => setFiles((prev) => [...prev, file])}
          />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="priority">Priority</label>
            <Listbox id="priority" className="field-input" value={priority} onChange={(e) => setPriority(e.target.value as RfiPriority)}>
              {RFI_PRIORITIES.map((p) => (
                <option key={p} value={p}>{RFI_PRIORITY_LABELS[p]}</option>
              ))}
            </Listbox>
          </div>
          <div>
            <label className="field-label" htmlFor="dueDate">Due date</label>
            <input id="dueDate" type="date" className="field-input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="assignedTo">Assignee</label>
            <Listbox id="assignedTo" className="field-input" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
              <option value="">Unassigned</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
              ))}
            </Listbox>
          </div>
          <div>
            <label className="field-label" htmlFor="discipline">Discipline *</label>
            <Listbox id="discipline" className="field-input" value={discipline} onChange={(e) => setDiscipline(e.target.value as RfiDiscipline)}>
              <option value="">Select…</option>
              {RFI_DISCIPLINES.map((d) => (
                <option key={d} value={d}>{RFI_DISCIPLINE_LABELS[d]}</option>
              ))}
            </Listbox>
          </div>
        </div>

        {discipline === 'other' && (
          <div>
            <label className="field-label" htmlFor="disciplineOther">Please specify *</label>
            <input id="disciplineOther" className="field-input" value={disciplineOther} onChange={(e) => setDisciplineOther(e.target.value)} />
          </div>
        )}

        {/* Cost impact: 4-state, revealing amount/currency/description
            whenever the level isn't 'no' (Yes/Potential/TBD all reveal, per
            the original spec's field rules). */}
        <div className="pt-2 border-t border-base-600 space-y-2">
          <label className="field-label" htmlFor="costImpactLevel">Cost impact</label>
          <Listbox
            id="costImpactLevel"
            className="field-input"
            value={costImpactLevel}
            onChange={(e) => setCostImpactLevel(e.target.value as RfiImpactLevel)}
          >
            {RFI_IMPACT_LEVELS.map((l) => (
              <option key={l} value={l}>{RFI_IMPACT_LEVEL_LABELS[l]}</option>
            ))}
          </Listbox>
          {costImpactLevel !== 'no' && (
            <div className="grid grid-cols-2 gap-4">
              <input
                className="field-input"
                type="number"
                placeholder="Amount"
                value={costImpactAmount}
                onChange={(e) => setCostImpactAmount(e.target.value)}
              />
              <input
                className="field-input"
                placeholder="Currency (e.g. USD)"
                value={costImpactCurrency}
                onChange={(e) => setCostImpactCurrency(e.target.value)}
              />
              <textarea
                className="field-input col-span-2 min-h-[64px]"
                placeholder="Cost impact description…"
                value={costImpactDescription}
                onChange={(e) => setCostImpactDescription(e.target.value)}
              />
            </div>
          )}
        </div>

        {/* Time impact: same 4-state shape, days + description instead of
            amount/currency. */}
        <div className="space-y-2">
          <label className="field-label" htmlFor="timeImpactLevel">Time impact</label>
          <Listbox
            id="timeImpactLevel"
            className="field-input"
            value={timeImpactLevel}
            onChange={(e) => setTimeImpactLevel(e.target.value as RfiImpactLevel)}
          >
            {RFI_IMPACT_LEVELS.map((l) => (
              <option key={l} value={l}>{RFI_IMPACT_LEVEL_LABELS[l]}</option>
            ))}
          </Listbox>
          {timeImpactLevel !== 'no' && (
            <div className="grid grid-cols-2 gap-4">
              <input
                className="field-input"
                type="number"
                placeholder="Days"
                value={timeImpactDays}
                onChange={(e) => setTimeImpactDays(e.target.value)}
              />
              <textarea
                className="field-input min-h-[64px]"
                placeholder="Time impact description…"
                value={timeImpactDescription}
                onChange={(e) => setTimeImpactDescription(e.target.value)}
              />
            </div>
          )}
        </div>

        {/* Drawing/Model Updated: same 4-state shape as cost/time above,
            but with its own field-specific wording ('potential'/'tbd' are
            two distinct reasons an update is still undecided, not a
            generic "maybe"; see DRAWING_UPDATE_STATUS_LABELS) and no
            amount/currency-or-days companion field, just status +
            description + a drawing-update owner (only meaningfully shown
            once status isn't 'no'). */}
        <div className="space-y-2">
          <label className="field-label" htmlFor="drawingImpactLevel">Drawing/model updated</label>
          <Listbox
            id="drawingImpactLevel"
            className="field-input"
            value={drawingImpactLevel}
            onChange={(e) => {
              const level = e.target.value as RfiImpactLevel;
              setDrawingImpactLevel(level);
              // Defaults the owner to the RFI's general assignee the first
              // time impact is raised above 'no'; editable from there.
              if (level !== 'no' && !drawingUpdateOwnerId && assignedTo) setDrawingUpdateOwnerId(assignedTo);
            }}
          >
            {RFI_IMPACT_LEVELS.map((l) => (
              <option key={l} value={l}>{DRAWING_UPDATE_STATUS_LABELS[l]}</option>
            ))}
          </Listbox>
          {drawingImpactLevel !== 'no' && (
            <div className="space-y-2">
              <textarea
                className="field-input min-h-[64px]"
                placeholder="Drawing/model update description…"
                value={drawingImpactDescription}
                onChange={(e) => setDrawingImpactDescription(e.target.value)}
              />
              <div>
                <label className="field-label" htmlFor="drawingUpdateOwnerId">Drawing update owner</label>
                <Listbox
                  id="drawingUpdateOwnerId"
                  className="field-input"
                  value={drawingUpdateOwnerId}
                  onChange={(e) => setDrawingUpdateOwnerId(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
                  ))}
                </Listbox>
              </div>
            </div>
          )}
        </div>

        <div className="flex gap-2 pt-2">
          <button type="button" onClick={handleClose} className="btn-secondary flex-1" disabled={mutation.isPending}>Cancel</button>
          <button type="button" onClick={() => mutation.mutate()} className="btn-primary flex-1" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving…' : 'Create RFI'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
