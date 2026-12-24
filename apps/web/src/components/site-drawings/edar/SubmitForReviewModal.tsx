import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../../ui/Modal';
import { Listbox } from '../../ui/Listbox';
import { apiErrorMessage } from '../../../lib/api/client';
import { getEdarSettings, submitForEngineeringReview, type EdarCommentInput } from '../../../lib/api/edar.api';
import { edarKeys, siteDrawingKeys } from '../../../lib/query-keys';
import type { EdarConsultantCode } from '@engineeringos/types';

interface DrawingRef { id: string; drawingNumber: string; revisionNumber?: string | null }

// Step 1 of EDAR, for the Document Controller: the consultant's status (A or B, as the project defines them), the
// consultant's comments typed in, each for one drawing or for the whole package, then Submit, which starts the 24-hour
// engineering review. The uploaded PDF is never changed. Works on drawings already in the register: no re-upload.
export function SubmitForReviewModal({ open, onClose, projectId, drawings, onSubmitted }: {
  open: boolean; onClose: () => void; projectId: string; drawings: DrawingRef[]; onSubmitted?: (refs: string[]) => void;
}) {
  const queryClient = useQueryClient();
  const settingsQuery = useQuery({ queryKey: edarKeys.settings(projectId), queryFn: () => getEdarSettings(projectId), enabled: open });
  const s = settingsQuery.data;
  const [code, setCode] = useState<EdarConsultantCode | ''>('');
  const [note, setNote] = useState('');
  const [packageLabel, setPackageLabel] = useState('');
  const multi = drawings.length > 1;
  const blank = (): EdarCommentInput => ({ text: '', scope: multi ? 'package' : 'drawing', drawingId: multi ? undefined : drawings[0]?.id });
  // One empty comment box from the start, so the Document Controller sees where the consultant's comments go.
  const [comments, setComments] = useState<EdarCommentInput[]>(() => [blank()]);
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () => submitForEngineeringReview(projectId, {
      drawingIds: drawings.map((d) => d.id), consultantCode: code as EdarConsultantCode, note: note.trim() || undefined,
      packageLabel: packageLabel.trim() || undefined,
      comments: comments.filter((c) => c.text.trim()).map((c) => ({ ...c, text: c.text.trim() })),
    }),
    onSuccess: (out) => {
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
      queryClient.invalidateQueries({ queryKey: edarKeys.dashboard(projectId) });
      for (const d of drawings) queryClient.invalidateQueries({ queryKey: edarKeys.drawing(projectId, d.id) });
      onSubmitted?.(out.commentRefs);
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err)),
  });

  const update = (i: number, patch: Partial<EdarCommentInput>) => setComments((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const missingDrawing = comments.some((c) => c.text.trim() && c.scope === 'drawing' && !c.drawingId);

  return (
    <Modal open={open} onClose={onClose} title={multi ? `Submit ${drawings.length} drawings for engineering review` : `Submit ${drawings[0]?.drawingNumber ?? ''} for engineering review`} eyebrow="M4 Engineering" wide>
      <form
        className="space-y-4"
        onSubmit={(e) => { e.preventDefault(); setError(''); if (!code) { setError('Select the consultant status: A or B.'); return; } mutation.mutate(); }}
      >
        <p className="text-sm text-ink-300">
          The consultant&apos;s approval does not release a drawing to construction. M4 Engineering reviews it within the
          project&apos;s {s?.slaHours ?? 24}-hour SLA, and only an M4 Engineering release makes it downloadable on site.
        </p>

        <fieldset className="space-y-2">
          <legend className="field-label">Consultant status</legend>
          <div className="grid sm:grid-cols-2 gap-2">
            {(['A', 'B'] as const).map((c) => (
              <label key={c} className={`panel p-4 cursor-pointer flex gap-2 items-start ${code === c ? 'ring-2 ring-blueprint' : ''}`}>
                <input type="radio" name="consultant-code" value={c} checked={code === c} onChange={() => setCode(c)} className="mt-2" />
                <span>
                  <span className="block text-sm font-semibold text-ink-100">{c === 'A' ? (s?.codeALabel ?? 'Code A: Approved') : (s?.codeBLabel ?? 'Code B: Approved with comments')}</span>
                  {(c === 'A' ? s?.codeADescription : s?.codeBDescription) && <span className="block text-xs text-ink-500">{c === 'A' ? s?.codeADescription : s?.codeBDescription}</span>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {multi && (
          <label className="block">
            <span className="field-label">Package name (for package comments)</span>
            <input className="field-input" value={packageLabel} onChange={(e) => setPackageLabel(e.target.value)} placeholder="e.g. AR partitions, Level 3" maxLength={300} />
          </label>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="field-label !mb-0">Consultant comments ({comments.filter((c) => c.text.trim()).length})</span>
            <button type="button" className="btn-secondary !px-2 !py-2" onClick={() => setComments((cs) => [...cs, blank()])}>Add another comment</button>
          </div>
          {comments.length === 0 && <p className="text-xs text-ink-500">No comments typed. Add each consultant comment, redline or instruction that affects construction.</p>}
          {comments.map((c, i) => (
            <div key={i} className="panel p-4 space-y-2" data-testid={`edar-comment-${i}`}>
              <textarea className="field-input min-h-[72px]" aria-label={`Comment ${i + 1}`} value={c.text} maxLength={8000}
                onChange={(e) => update(i, { text: e.target.value })} placeholder="Type the consultant's comment exactly as written. Leave empty if there are none." />
              <div className="flex flex-wrap gap-2 items-center">
                {multi && (
                  <Listbox aria-label={`Comment ${i + 1} applies to`} className="field-input w-auto text-xs !py-2" value={c.scope === 'package' ? 'package' : (c.drawingId ?? '')}
                    onChange={(e) => update(i, e.target.value === 'package' ? { scope: 'package', drawingId: undefined } : { scope: 'drawing', drawingId: e.target.value || undefined })}>
                    <option value="package">Whole package ({drawings.length} drawings)</option>
                    {drawings.map((d) => <option key={d.id} value={d.id}>{d.drawingNumber}</option>)}
                  </Listbox>
                )}
                <input className="field-input w-28 text-xs !py-2" aria-label={`Comment ${i + 1} page`} placeholder="Page" value={c.pageRef ?? ''} onChange={(e) => update(i, { pageRef: e.target.value })} maxLength={50} />
                <input className="field-input w-40 text-xs !py-2" aria-label={`Comment ${i + 1} location`} placeholder="Location / grid" value={c.locationRef ?? ''} onChange={(e) => update(i, { locationRef: e.target.value })} maxLength={300} />
                <input className="field-input w-36 text-xs !py-2" aria-label={`Comment ${i + 1} discipline`} placeholder="Discipline" value={c.discipline ?? ''} onChange={(e) => update(i, { discipline: e.target.value })} maxLength={100} />
                <button type="button" className="btn-ghost !px-2 !py-2 text-xs ml-auto" onClick={() => setComments((cs) => cs.filter((_, j) => j !== i))}>Remove</button>
              </div>
            </div>
          ))}
        </div>

        <label className="block">
          <span className="field-label">Note to the reviewer (optional)</span>
          <textarea className="field-input min-h-[56px]" value={note} onChange={(e) => setNote(e.target.value)} maxLength={4000} />
        </label>

        {(error || missingDrawing) && <p className="field-error">{error || 'Choose the drawing each drawing-level comment belongs to.'}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={mutation.isPending || missingDrawing}>
            {mutation.isPending ? 'Submitting…' : 'Submit for engineering review'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
