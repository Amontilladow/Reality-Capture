import { AnimatedButton } from '../ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import { confirmDialog } from '../../store/confirm.store';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useDialog } from '../../lib/hooks/use-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Pin } from '../../lib/api/drawings.api';
import { listCaptures, uploadCapture } from '../../lib/api/captures.api';
import { updateLocation, archiveLocation, convertPinToSnag, type ProjectMember } from '../../lib/api/projects.api';
import { updateIssue } from '../../lib/api/issues.api';
import { updateSnagItem } from '../../lib/api/snagging.api';
import { CaptureGrid } from '../captures/CaptureGrid';
import { PinReality } from '../reality/PinReality';
import { ElementSearch } from '../bim-viewer/ElementSearch';
import type { BimElementDetail } from '../../lib/api/bim.api';
import { apiErrorMessage } from '../../lib/api/client';
import { Listbox } from '../ui/Listbox';
import { TakePhotoButton } from '../ui/TakePhotoButton';
import { EditIcon } from '../ui/icons';
import { captureKeys, pinKeys } from '../../lib/query-keys';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

type LinkedElement = { id: string; name: string; ifcType: string };

export function PinPanel({
  projectId,
  pin,
  members,
  onClose,
  onMove,
  onDeleted,
}: {
  projectId: string;
  pin: Pin | null;
  members: ProjectMember[];
  onClose: () => void;
  onMove: (pin: Pin) => void;
  onDeleted: () => void;
}) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useDialog(Boolean(pin), onClose, panelRef);
  const [uploading, setUploading] = useState(false);
  const can = useProjectAccess(projectId);
  const [error, setError] = useState('');
  const [is360, setIs360] = useState(false);

  const [editingTitle, setEditingTitle] = useState(false);
  const [title, setTitle] = useState('');
  const lastSavedTitle = useRef('');
  const [editingNote, setEditingNote] = useState(false);
  const [note, setNote] = useState('');
  const lastSavedNote = useRef('');
  const [linkedElement, setLinkedElement] = useState<LinkedElement | null>(null);
  const [pickingElement, setPickingElement] = useState(false);
  const [linkedRecord, setLinkedRecord] = useState(pin?.linkedRecord ?? null);
  const [assignedTo, setAssignedTo] = useState(pin?.assignedTo ?? '');

  // Resets the local edit buffer only when the selected pin changes.
  // Deliberately excludes pin?.name/description/elementId/etc: those fields
  // update on this panel's own rename/note/link-element mutations, and
  // re-running the reset on that change would fight the mutations' own
  // onSuccess handlers (see the snapshot-prop note in invalidatePin below).
  useEffect(() => {
    const n = pin?.name ?? '';
    const d = pin?.description ?? '';
    setTitle(n);
    lastSavedTitle.current = n;
    setNote(d);
    lastSavedNote.current = d;
    setLinkedElement(
      pin?.elementId ? { id: pin.elementId, name: pin.elementName ?? '', ifcType: pin.elementIfcType ?? '' } : null,
    );
    setLinkedRecord(pin?.linkedRecord ?? null);
    setAssignedTo(pin?.assignedTo ?? '');
    setEditingTitle(false);
    setEditingNote(false);
    setPickingElement(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin?.locationId]);

  function invalidatePin() {
    // Refreshes the marker list on the plan; but the panel you're looking
    // at right now is holding a snapshot `pin` prop, not this query's data,
    // so it will NOT pick up the change on its own. Display below reads
    // from `title`/`note` (already holding the just-saved value) instead
    // of `pin.name`/`pin.description` specifically to avoid that gap.
    queryClient.invalidateQueries({ queryKey: pinKeys.all(projectId) });
  }

  const renameMutation = useMutation({
    mutationFn: async () => {
      const trimmedTitle = title.trim() || 'Untitled pin';
      await updateLocation(projectId, pin!.locationId, { name: trimmedTitle });
      if (linkedRecord?.type === 'issue') {
        await updateIssue(projectId, linkedRecord.id, { title: trimmedTitle });
      }
    },
    onSuccess: () => {
      lastSavedTitle.current = title.trim() || 'Untitled pin';
      setTitle(lastSavedTitle.current);
      invalidatePin();
      setEditingTitle(false);
    },
  });

  const noteMutation = useMutation({
    mutationFn: async () => {
      await updateLocation(projectId, pin!.locationId, { description: note });
      if (linkedRecord?.type === 'issue') {
        await updateIssue(projectId, linkedRecord.id, { description: note });
      }
    },
    onSuccess: () => {
      lastSavedNote.current = note;
      invalidatePin();
      setEditingNote(false);
    },
  });

  const elementMutation = useMutation({
    mutationFn: async (element: BimElementDetail | null) => {
      await updateLocation(projectId, pin!.locationId, { elementId: element?.id ?? null });
      if (linkedRecord?.type === 'issue') {
        await updateIssue(projectId, linkedRecord.id, { elementId: element?.id ?? null });
      }
    },
    onSuccess: (_data, element) => {
      setLinkedElement(element ? { id: element.id, name: element.ifcName ?? '', ifcType: element.ifcType } : null);
      setPickingElement(false);
      invalidatePin();
    },
  });

  // Mirrors renameMutation's shape: which record actually gets updated
  // depends on linkedRecord.type, exactly like title/note/element edits
  // above; a pin converted to a snag is assigned against the snag record,
  // not a now-nonexistent issue.
  const assignMutation = useMutation({
    mutationFn: async (newAssignedTo: string) => {
      const value = newAssignedTo || undefined;
      if (linkedRecord?.type === 'issue') {
        await updateIssue(projectId, linkedRecord.id, { assignedTo: value });
      } else if (linkedRecord?.type === 'snag') {
        await updateSnagItem(projectId, linkedRecord.id, { assignedTo: value });
      }
    },
    onSuccess: (_data, newAssignedTo) => {
      setAssignedTo(newAssignedTo);
      invalidatePin();
    },
  });

  const convertToSnagMutation = useMutation({
    mutationFn: () => convertPinToSnag(projectId, pin!.locationId),
    onSuccess: (snag) => {
      setLinkedRecord({ type: 'snag', id: snag.id });
      // convertPinToSnag() carries over title/description but not the
      // issue's assignee; the new snag item starts unassigned, so the
      // select shouldn't keep showing the old issue's assignee.
      setAssignedTo('');
      invalidatePin();
    },
  });

  const capturesQuery = useQuery({
    queryKey: captureKeys.pin(projectId, pin?.locationId),
    queryFn: () => listCaptures(projectId, { locationId: pin!.locationId, perPage: 50 }),
    enabled: Boolean(pin),
  });

  const archiveMutation = useMutation({
    mutationFn: () => archiveLocation(projectId, pin!.locationId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: pinKeys.all(projectId) });
      onDeleted();
    },
  });

  async function handleDelete() {
    if (!pin) return;
    if (await confirmDialog('Delete this pin? Its photos, videos, and notes will be hidden, not permanently lost.')) {
      archiveMutation.mutate();
    }
  }

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow picking the same file again
    if (file) void uploadFile(file);
  }

  async function uploadFile(file: File) {
    if (!pin) return;

    setUploading(true);
    setError('');
    try {
      await uploadCapture(projectId, file, {
        captureType: file.type.startsWith('video/') ? 'video' : (is360 ? 'photo_360' : 'photo_standard'),
        locationId: pin.locationId,
        title: file.name.replace(/\.[^./]+$/, ''),
      });
      queryClient.invalidateQueries({ queryKey: captureKeys.pin(projectId, pin.locationId) });
      invalidatePin();
      // Reset rather than leave it checked: a 360° photo is the
      // exception here, not the common case, so the next upload from this
      // same panel shouldn't silently inherit the previous choice.
      setIs360(false);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  if (!pin) return null;

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 sm:p-6">
      <div className="dialog-backdrop-in absolute inset-0 bg-base-950/70 backdrop-blur-sm" onClick={onClose} aria-hidden="true" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Pin" tabIndex={-1} className="dialog-in relative w-full max-w-2xl max-h-[calc(100dvh-2rem)] sm:max-h-[min(85dvh,calc(100dvh-3rem))] rounded-card border border-ink-100/10 bg-base-800 text-ink-100 shadow-xl overflow-hidden flex flex-col focus:outline-none">
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-base-600 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="text-xs text-ink-500 mb-0 font-medium">Pin</div>
            {editingTitle ? (
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  className="field-input !py-2 text-base font-semibold"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') renameMutation.mutate(); if (e.key === 'Escape') { setTitle(lastSavedTitle.current); setEditingTitle(false); } }}
                />
                <button onClick={() => renameMutation.mutate()} disabled={renameMutation.isPending} className="btn-primary !px-4 !py-2 shrink-0">
                  Save
                </button>
                <button onClick={() => { setTitle(lastSavedTitle.current); setEditingTitle(false); }} className="btn-ghost !px-2 !py-2 shrink-0">Cancel</button>
              </div>
            ) : (
              <button onClick={() => setEditingTitle(true)} className="flex items-center gap-2 min-w-0 hover:text-blueprint text-left">
                <h3 className="text-base font-bold truncate">{title || 'Untitled pin'}</h3>
                <EditIcon className="w-3.5 h-3.5 text-ink-500 shrink-0" />
              </button>
            )}
            {linkedRecord && (
              <div className="flex items-center gap-2 mt-2">
                <span className="text-xs text-ink-500 font-medium">Assignee</span>
                <Listbox aria-label="Assigned to"
                  className="field-input w-auto !py-2 !text-xs"
                  value={assignedTo}
                  onChange={(e) => assignMutation.mutate(e.target.value)}
                  disabled={assignMutation.isPending}
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
                  ))}
                </Listbox>
              </div>
            )}
            {assignMutation.isError && <p className="field-error mt-2">{apiErrorMessage(assignMutation.error)}</p>}
            {linkedRecord?.type === 'issue' && (
              <div className="flex items-center gap-2">
                <Link
                  to={`/projects/${projectId}/issues?issueId=${linkedRecord.id}`}
                  className="text-xs text-blueprint hover:text-blueprint-hover px-2"
                >
                  View in Issues
                </Link>
                <button
                  onClick={() => convertToSnagMutation.mutate()}
                  disabled={convertToSnagMutation.isPending}
                  className="btn-ghost !px-2 !py-2 "
                >
                  {convertToSnagMutation.isPending ? 'Converting…' : 'Mark as snag'}
                </button>
              </div>
            )}
            {linkedRecord?.type === 'snag' && (
              <Link
                to={`/projects/${projectId}/snagging?snagId=${linkedRecord.id}`}
                className="text-xs text-blueprint hover:text-blueprint-hover px-2"
              >
                View in Snagging
              </Link>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={() => onMove(pin)} className="btn-ghost !px-2 !py-2 " title="Move this pin to a new spot on the drawing">
              Move
            </button>
            <AnimatedButton animation={aTrash} interaction="hover"
              onClick={handleDelete}
              disabled={archiveMutation.isPending}
              className="btn-ghost !px-2 !py-2 text-danger hover:!bg-danger/10"
            >
              {archiveMutation.isPending ? 'Deleting…' : 'Delete'}
            </AnimatedButton>
            <button onClick={onClose} className="text-ink-500 hover:text-ink-100 !px-2" aria-label="Close">
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>
        {archiveMutation.isError && (
          <p className="field-error px-6 pt-2">{apiErrorMessage(archiveMutation.error)}</p>
        )}

        <div className="p-4 sm:p-6 overflow-y-auto space-y-4">
          {pin.purpose === 'camera_location' && <PinReality projectId={projectId} locationId={pin.locationId} captures={capturesQuery.data?.data ?? []} />}

          {/* Note */}
          <div>
            <div className="field-label">Note</div>
            {editingNote ? (
              <div className="space-y-2">
                <textarea
                  autoFocus
                  className="field-input min-h-[72px]"
                  placeholder="Add a note about this pin…"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="flex gap-2">
                  <button onClick={() => noteMutation.mutate()} disabled={noteMutation.isPending} className="btn-primary !px-4 !py-2 ">
                    {noteMutation.isPending ? 'Saving…' : 'Save note'}
                  </button>
                  <button onClick={() => { setNote(lastSavedNote.current); setEditingNote(false); }} className="btn-ghost !px-2 !py-2 ">Cancel</button>
                </div>
              </div>
            ) : note ? (
              <button onClick={() => setEditingNote(true)} className="panel p-4 text-sm text-ink-100 text-left w-full hover:border-blueprint/50 transition-colors">
                {note}
              </button>
            ) : (
              <button onClick={() => setEditingNote(true)} className="text-sm text-ink-500 hover:text-blueprint">
                + Add a note
              </button>
            )}
          </div>

          {/* BIM element link */}
          <div>
            <div className="field-label">BIM element</div>
            {pickingElement ? (
              <div className="space-y-2">
                <ElementSearch
                  projectId={projectId}
                  placeholder="Search elements to link…"
                  className="w-full"
                  onSelect={(el) => elementMutation.mutate(el)}
                />
                <button onClick={() => setPickingElement(false)} className="btn-ghost !px-2 !py-2 ">
                  Cancel
                </button>
              </div>
            ) : linkedElement ? (
              <div className="flex items-center justify-between gap-2 panel p-4">
                <div className="min-w-0">
                  <div className="text-sm text-ink-100 truncate">{linkedElement.name || 'Unnamed element'}</div>
                  <div className="text-xs text-ink-500">{linkedElement.ifcType.replace('IFC', '')}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {pin.elementModelId && pin.elementGuid && (
                    <Link
                      to={`/projects/${projectId}/bim/${pin.elementModelId}?guid=${pin.elementGuid}`}
                      className="text-xs text-blueprint hover:text-blueprint-hover px-2"
                    >
                      View in 3D
                    </Link>
                  )}
                  <button onClick={() => setPickingElement(true)} className="btn-ghost !px-2 !py-2 ">Change</button>
                  <button
                    onClick={() => elementMutation.mutate(null)}
                    disabled={elementMutation.isPending}
                    className="btn-ghost !px-2 !py-2 text-danger hover:!bg-danger/10"
                  >
                    Unlink
                  </button>
                </div>
              </div>
            ) : (
              <button onClick={() => setPickingElement(true)} className="text-sm text-ink-500 hover:text-blueprint">
                + Link to a BIM element
              </button>
            )}
          </div>

          {/* Two ways in: Upload picks an existing photo/video (gallery or
              files), Take photo opens the camera (phone camera app, or a
              webcam window on a computer); see TakePhotoButton. */}
          <div hidden={!can.capturesCreate}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*"
              className="hidden"
              onChange={handleFile}
            />
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => fileInputRef.current?.click()} disabled={uploading} className="btn-primary justify-center">
                {uploading ? 'Uploading…' : '+ Upload photo or video'}
              </button>
              <TakePhotoButton className="btn-secondary justify-center" disabled={uploading} onPhoto={(file) => void uploadFile(file)} />
            </div>
            <label className="flex items-center gap-2 mt-2 text-xs text-ink-500 hover:text-ink-100 cursor-pointer w-fit">
              <input
                type="checkbox"
                checked={is360}
                onChange={(e) => setIs360(e.target.checked)}
                disabled={uploading}
                className="accent-signal"
              />
              This is a 360° photo
            </label>
            {error && <p className="field-error">{error}</p>}
          </div>

          <div>
            <div className="field-label">
              History ({capturesQuery.data?.data.length ?? 0})
            </div>
            {capturesQuery.isLoading && <p className="text-sm text-ink-500">Loading…</p>}
            {capturesQuery.data && capturesQuery.data.data.length > 0 ? (
              <CaptureGrid projectId={projectId} captures={capturesQuery.data.data} />
            ) : (
              !capturesQuery.isLoading && (
                <div className="panel p-8 text-center text-sm text-ink-500">
                  Nothing here yet. Add the first photo or video above.
                </div>
              )
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

