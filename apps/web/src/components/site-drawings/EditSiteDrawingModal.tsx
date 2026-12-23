import { useEffect, useState } from 'react';
import { siteDrawingKeys } from '../../lib/query-keys';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../ui/Modal';
import { apiErrorMessage } from '../../lib/api/client';
import { updateSiteDrawing, checkSiteDrawingNumberExists, type SiteDrawingWithCurrentRevision, type ContractorPartyType } from '../../lib/api/site-drawings.api';
import { PartyPicker } from './PartyPicker';

// The write-access gap the user hit directly: once a drawing has left the
// Review Queue (or was never flagged for review at all), there was no way
// back in to fix an extractor mistake -- e.g. four distinct drawings
// collapsing into one "PR-169 / SE45_01" register entry. This is the same
// correction resolveReview() already offers a reviewer, reachable here for
// any drawing already sitting plainly in the register.
//
// `prefill`, when given (from "Re-extract" re-reading the stored file),
// seeds the form with freshly re-extracted values instead of the
// drawing's own current ones -- still just a starting point the user
// reviews and can edit before Save, never applied automatically.
export function EditSiteDrawingModal({ open, onClose, projectId, drawing, prefill }: {
  open: boolean; onClose: () => void; projectId: string; drawing: SiteDrawingWithCurrentRevision;
  prefill?: { drawingNumber?: string; drawingTitle?: string; revisionNumber?: string };
}) {
  const queryClient = useQueryClient();
  const [drawingNumber, setDrawingNumber] = useState(prefill?.drawingNumber ?? drawing.drawingNumber);
  const [drawingTitle, setDrawingTitle] = useState(prefill?.drawingTitle ?? drawing.drawingTitle);
  const [revisionNumber, setRevisionNumber] = useState(prefill?.revisionNumber ?? drawing.currentRevision?.revisionNumber ?? '');
  // The register's other columns. Only the ones actually changed are sent.
  const [discipline, setDiscipline] = useState(drawing.discipline ?? '');
  const [originator, setOriginator] = useState(drawing.originator ?? '');
  const [buildingOrZone, setBuildingOrZone] = useState(drawing.buildingOrZone ?? '');
  const [floorOrLevel, setFloorOrLevel] = useState(drawing.floorOrLevel ?? '');
  const [responsibleSubcontractor, setResponsibleSubcontractor] = useState(drawing.responsibleSubcontractor ?? '');
  const isSiteDrawing = (drawing.documentCategory ?? 'SITE_DRAWING') === 'SITE_DRAWING';
  const storedParty: ContractorPartyType = drawing.submissionType === 'subcontractor' ? 'subcontractor' : 'main_contractor';
  const [party, setParty] = useState<ContractorPartyType>(storedParty);

  // A drawing number must be unique in this register -- same live,
  // debounced check as the Register modal, excluding this drawing's own
  // row so leaving the number unchanged (or changing something else) is
  // never flagged against itself.
  const [debouncedDrawingNumber, setDebouncedDrawingNumber] = useState(drawingNumber.trim());
  useEffect(() => {
    const t = setTimeout(() => setDebouncedDrawingNumber(drawingNumber.trim()), 400);
    return () => clearTimeout(t);
  }, [drawingNumber]);
  const duplicateCheck = useQuery({
    queryKey: siteDrawingKeys.numberExists(projectId, debouncedDrawingNumber, drawing.id),
    queryFn: () => checkSiteDrawingNumberExists(projectId, debouncedDrawingNumber, drawing.id),
    enabled: Boolean(debouncedDrawingNumber),
  });
  const isDuplicateNumber = Boolean(duplicateCheck.data?.exists);

  const mutation = useMutation({
    mutationFn: () => updateSiteDrawing(projectId, drawing.id, {
      drawingNumber: drawingNumber.trim(),
      drawingTitle: drawingTitle.trim(),
      ...(drawing.currentRevision ? { revisionNumber: revisionNumber.trim() } : {}),
      ...(discipline.trim() !== (drawing.discipline ?? '') ? { discipline: discipline.trim() } : {}),
      ...(originator.trim() !== (drawing.originator ?? '') ? { originator: originator.trim() } : {}),
      ...(buildingOrZone.trim() !== (drawing.buildingOrZone ?? '') ? { buildingOrZone: buildingOrZone.trim() } : {}),
      ...(floorOrLevel.trim() !== (drawing.floorOrLevel ?? '') ? { floorOrLevel: floorOrLevel.trim() } : {}),
      ...(responsibleSubcontractor.trim() !== (drawing.responsibleSubcontractor ?? '') ? { responsibleSubcontractor: responsibleSubcontractor.trim() } : {}),
      ...(isSiteDrawing && party !== storedParty ? { submissionType: party } : {}),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.detail(projectId, drawing.id) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.revisions(projectId, drawing.id) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
      onClose();
    },
  });

  const canSubmit = Boolean(
    drawingNumber.trim() && drawingTitle.trim() && (!drawing.currentRevision || revisionNumber.trim()) && !isDuplicateNumber,
  );

  return (
    <Modal open={open} onClose={onClose} eyebrow="Site Drawing Hub" title="Correct drawing details">
      <div className="space-y-4">
        <p className="text-xs text-ink-500">
          Fix a mistake the extractor made -- this changes the register entry itself, not just this revision's pending review.
        </p>
        {prefill && (
          <p className="text-xs text-blueprint">
            These fields were just re-read from the drawing's own file. Review them before saving -- nothing has been changed yet.
          </p>
        )}
        <div>
          <label className="field-label" htmlFor="edit-drawing-number">Drawing number</label>
          <input
            id="edit-drawing-number" className={`field-input ${isDuplicateNumber ? '!border-danger' : ''}`}
            value={drawingNumber} onChange={(e) => setDrawingNumber(e.target.value)}
          />
          {isDuplicateNumber && (
            <p className="field-error">
              Drawing number "{drawingNumber.trim()}" is already used by another drawing in this register ("{duplicateCheck.data?.existingTitle}").
              A drawing number must be unique.
            </p>
          )}
        </div>
        <div>
          <label className="field-label" htmlFor="edit-drawing-title">Drawing title</label>
          <input id="edit-drawing-title" className="field-input" value={drawingTitle} onChange={(e) => setDrawingTitle(e.target.value)} />
        </div>
        {drawing.currentRevision && (
          <div>
            <label className="field-label" htmlFor="edit-revision-number">Current revision</label>
            <input id="edit-revision-number" className="field-input" value={revisionNumber} onChange={(e) => setRevisionNumber(e.target.value)} />
          </div>
        )}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="edit-discipline">Discipline</label>
            <input id="edit-discipline" className="field-input" value={discipline} onChange={(e) => setDiscipline(e.target.value)} placeholder="e.g. CW, ST" />
          </div>
          <div>
            <label className="field-label" htmlFor="edit-originator">Originator</label>
            <input id="edit-originator" className="field-input" value={originator} onChange={(e) => setOriginator(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor="edit-zone">Building / zone</label>
            <input id="edit-zone" className="field-input" value={buildingOrZone} onChange={(e) => setBuildingOrZone(e.target.value)} />
          </div>
          <div>
            <label className="field-label" htmlFor="edit-level">Floor / level</label>
            <input id="edit-level" className="field-input" value={floorOrLevel} onChange={(e) => setFloorOrLevel(e.target.value)} />
          </div>
          {isSiteDrawing && (
            <div className="col-span-2">
              <PartyPicker value={party} onChange={setParty} />
            </div>
          )}
          <div className="col-span-2">
            <label className="field-label" htmlFor="edit-subcontractor">Responsible subcontractor</label>
            <input id="edit-subcontractor" className="field-input" value={responsibleSubcontractor} onChange={(e) => setResponsibleSubcontractor(e.target.value)} />
          </div>
        </div>
        {mutation.isError && <p className="field-error">{apiErrorMessage(mutation.error)}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="btn-ghost">Cancel</button>
          <button onClick={() => mutation.mutate()} disabled={!canSubmit || mutation.isPending} className="btn-primary">
            {mutation.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
