import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { IssueType, IssuePriority, IssueDiscipline, IssueCategory, ProjectRole, CompanyRole } from '@engineeringos/types';
import { ISSUE_EVIDENCE_ACCEPT } from '@engineeringos/types';
import { Modal } from '../ui/Modal';
import { HelpLink } from '../help/HelpLink';
import { createIssue, updateIssue, addEvidenceCapture, uploadIssueAttachment, type IssueDetailItem } from '../../lib/api/issues.api';
import { uploadCapture } from '../../lib/api/captures.api';
import type { CameraVector } from '../bim-viewer/BimViewer';
import type { ProjectMember } from '../../lib/api/projects.api';
import type { ProjectHierarchy } from '../../lib/api/projects.api';
import { BuildingLevelRoomPicker, type HierarchySelection } from '../hierarchy/BuildingLevelRoomPicker';
import {
  ISSUE_TYPES, ISSUE_TYPE_LABELS, ISSUE_PRIORITIES, PRIORITY_LABELS,
  ISSUE_DISCIPLINES, ISSUE_DISCIPLINE_LABELS, ISSUE_CATEGORIES, ISSUE_CATEGORY_LABELS,
  PROJECT_ROLE_LABELS, COMPANY_ROLE_LABELS, deadlineFromDateInput, deadlineInputValue,
} from '../../lib/constants/issue-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { useToastStore } from '../../store/toast.store';
import { Listbox } from '../ui/Listbox';
import { TakePhotoButton } from '../ui/TakePhotoButton';
import { invalidateIssue, invalidateProjectIssues } from '../../lib/issue-queries';
import { useRealityCapture } from '../../lib/hooks/use-reality-capture';
import { captureKeys } from '../../lib/query-keys';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

export function IssueFormModal({
  open,
  onClose,
  projectId,
  members,
  hierarchy,
  issue,
  draftValues,
  defaultElementId,
  defaultElementName,
  viewState,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  members: ProjectMember[];
  hierarchy: ProjectHierarchy[];
  issue?: IssueDetailItem;
  // Pre-fills a brand-new (never submitted) issue, e.g. from an AI-generated
  // draft; only used when `issue` is absent (create mode); the user still
  // edits and submits through this exact same form and createIssue() call.
  draftValues?: { title?: string; description?: string; issueType?: IssueType; priority?: IssuePriority; discipline?: IssueDiscipline; deadline?: string };
  defaultElementId?: string;
  defaultElementName?: string;
  // Captured automatically from the BIM viewer when "Raise issue" is
  // clicked there; not user-editable, so no corresponding form field.
  viewState?: {
    modelId: string;
    cameraPosition: CameraVector;
    cameraTarget: CameraVector;
    screenshotStorageKey?: string | null;
  };
}) {
  const can = useProjectAccess(projectId);
  const { enabled: reality } = useRealityCapture();
  const isEdit = Boolean(issue);
  const queryClient = useQueryClient();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [issueType, setIssueType] = useState<IssueType>('defect');
  const [priority, setPriority] = useState<IssuePriority>('medium');
  const [discipline, setDiscipline] = useState<IssueDiscipline | ''>('');
  const [category, setCategory] = useState<IssueCategory | ''>('');
  const [assignedTo, setAssignedTo] = useState('');
  const [place, setPlace] = useState<HierarchySelection>({ buildingId: '', levelId: '', locationId: '' });
  const [deadline, setDeadline] = useState('');
  const [error, setError] = useState('');
  // Evidence photos picked before the issue exists yet; uploaded as captures
  // marked as issue evidence (kept out of the Reality Capture library)
  // and linked via issue_captures right after the issue itself is created,
  // same mechanism IssueDetail's "Attach existing capture" already uses,
  // just for a brand-new photo instead of picking one already on the project.
  const [photos, setPhotos] = useState<{ file: File; previewUrl: string }[]>([]);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const d = !issue ? draftValues : undefined;
    setTitle(issue?.title ?? d?.title ?? '');
    setDescription(issue?.description ?? d?.description ?? '');
    setIssueType(issue?.issueType ?? d?.issueType ?? 'defect');
    setPriority(issue?.priority ?? d?.priority ?? 'medium');
    setDiscipline(issue?.discipline ?? d?.discipline ?? '');
    setCategory(issue?.category ?? '');
    setAssignedTo(issue?.assignedTo ?? '');
    setPlace({
      buildingId: issue?.buildingId ?? '',
      levelId: issue?.levelId ?? '',
      locationId: issue?.locationId ?? '',
    });
    setDeadline(deadlineInputValue(issue?.deadline ?? d?.deadline));
    setError('');
    setPhotos((prev) => {
      prev.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      return [];
    });
    setUploadProgress(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- draftValues intentionally excluded: only applied on (re)open, not on every identity change
  }, [open, issue]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!title.trim()) throw new Error('Title is required.');
      if (!discipline) throw new Error('Discipline is required.');
      if (!deadline) throw new Error('Deadline is required.');
      const deadlineIso = deadlineFromDateInput(deadline);
      if (isEdit && issue) {
        return updateIssue(projectId, issue.id, {
          title: title.trim(),
          description: description || undefined,
          priority,
          discipline,
          category: category || undefined,
          buildingId: place.buildingId || undefined,
          levelId: place.levelId || undefined,
          locationId: place.locationId || undefined,
          assignedTo: assignedTo || undefined,
          deadline: deadlineIso,
        });
      }
      const created = await createIssue(projectId, {
        issueType,
        title: title.trim(),
        description: description || undefined,
        priority,
        discipline,
        category: category || undefined,
        buildingId: place.buildingId || undefined,
        levelId: place.levelId || undefined,
        locationId: place.locationId || undefined,
        assignedTo: assignedTo || undefined,
        elementId: defaultElementId,
        deadline: deadlineIso,
        modelId: viewState?.modelId,
        cameraPosX: viewState?.cameraPosition.x,
        cameraPosY: viewState?.cameraPosition.y,
        cameraPosZ: viewState?.cameraPosition.z,
        cameraTargetX: viewState?.cameraTarget.x,
        cameraTargetY: viewState?.cameraTarget.y,
        cameraTargetZ: viewState?.cameraTarget.z,
        screenshotStorageKey: viewState?.screenshotStorageKey ?? undefined,
      });

      // Upload each picked photo as an evidence capture, then link it to the
      // new issue;
      // sequential, not parallel, so uploadProgress reflects real completion
      // and one failed upload doesn't race the others.
      // The issue already exists at this point, so a failed photo must not look like a failed save (a retry
      // would create a duplicate). Report it and let the form close; photos can be attached from the issue.
      if (photos.length > 0) {
        setUploadProgress({ done: 0, total: photos.length });
        let attached = 0;
        try {
          for (const { file } of photos) {
            // Photos from people who hold captures stay linked to the place; everything else is a file on the issue.
            if (!file.type.startsWith('image/') || !can.snagsCreate) {
              await uploadIssueAttachment(projectId, created.id, file);
              attached += 1;
              setUploadProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
              continue;
            }
            const capture = await uploadCapture(projectId, file, {
              captureType: 'photo_standard',
              ...(can.capturesCreate ? {} : { origin: 'issue_evidence' as const }),
              locationId: place.locationId || undefined,
              // No origin here: linking marks it as evidence, so a failed link leaves it visible in the library.
              title: `Evidence: ${title.trim()}`,
            });
            await addEvidenceCapture(projectId, created.id, capture.id);
            attached += 1;
            setUploadProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
          }
        } catch (err) {
          useToastStore.getState().show(
            `Issue saved, but ${photos.length - attached} of ${photos.length} file(s) could not be attached: ${apiErrorMessage(err)} Open the issue to add them.`,
            'danger',
          );
        }
      }

      return created;
    },
    onSuccess: () => {
      if (isEdit && issue) invalidateIssue(queryClient, projectId, issue.id);
      else invalidateProjectIssues(queryClient, projectId);
      if (photos.length > 0) queryClient.invalidateQueries({ queryKey: captureKeys.all(projectId) });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err)),
  });

  return (
    <Modal open={open} onClose={onClose} title={isEdit ? 'Edit issue' : 'New issue'} wide>
      <div className="space-y-4">
        <div className="flex justify-end -mt-2">
          <HelpLink slug={isEdit ? 'updating-an-issue' : 'creating-an-issue'} label={isEdit ? 'How to update an issue' : 'How to fill out an issue'} />
        </div>
        {error && <p className="field-error">{error}</p>}

        {!isEdit && defaultElementId && (
          <div className="text-xs text-ink-500 bg-base-700/40 rounded px-4 py-2">
            BIM element: <span className="text-ink-100">{defaultElementName || defaultElementId}</span>
          </div>
        )}

        {!isEdit && viewState && (
          <div className="text-xs text-ink-500 bg-base-700/40 rounded px-4 py-2">
            3D view captured{viewState.screenshotStorageKey ? ' with screenshot' : ''}. “View in 3D” will reopen this exact vantage point.
          </div>
        )}

        <div>
          <label className="field-label" htmlFor="title">Title *</label>
          <input id="title" className="field-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Describe the coordination issue" />
        </div>

        <div>
          <label className="field-label" htmlFor="description">Description</label>
          <textarea id="description" className="field-input min-h-[72px]" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>

        <div className="grid grid-cols-2 gap-4">
          {!isEdit && (
            <div>
              <label className="field-label" htmlFor="issueType">Type</label>
              <Listbox id="issueType" className="field-input" value={issueType} onChange={(e) => setIssueType(e.target.value as IssueType)}>
                {ISSUE_TYPES.map((t) => (
                  <option key={t} value={t}>{ISSUE_TYPE_LABELS[t]}</option>
                ))}
              </Listbox>
            </div>
          )}
          <div>
            <label className="field-label" htmlFor="priority">Priority</label>
            <Listbox id="priority" className="field-input" value={priority} onChange={(e) => setPriority(e.target.value as IssuePriority)}>
              {ISSUE_PRIORITIES.map((p) => (
                <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>
              ))}
            </Listbox>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="assignedTo">Assignee</label>
            <Listbox id="assignedTo" className="field-input" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
              <option value="">Unassigned</option>
              {members.map((m) => {
                const name = [m.firstName, m.lastName].filter(Boolean).join(' ') || m.email;
                const roleLabel = PROJECT_ROLE_LABELS[m.role as ProjectRole] ?? COMPANY_ROLE_LABELS[m.role as CompanyRole] ?? m.role;
                return (
                  <option key={m.userId} value={m.userId}>{name} ({roleLabel})</option>
                );
              })}
            </Listbox>
          </div>
          <div>
            <label className="field-label" htmlFor="deadline">Deadline *</label>
            <input id="deadline" type="date" required className="field-input" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="discipline">Discipline *</label>
            <Listbox
              id="discipline"
              className="field-input"
              value={discipline}
              onChange={(e) => setDiscipline(e.target.value as IssueDiscipline)}
            >
              <option value="" disabled>Select discipline…</option>
              {ISSUE_DISCIPLINES.map((d) => (
                <option key={d} value={d}>{ISSUE_DISCIPLINE_LABELS[d]}</option>
              ))}
            </Listbox>
          </div>
          <div>
            <label className="field-label" htmlFor="category">Category</label>
            <Listbox
              id="category"
              className="field-input"
              value={category}
              onChange={(e) => setCategory(e.target.value as IssueCategory)}
            >
              <option value="">None</option>
              {ISSUE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{ISSUE_CATEGORY_LABELS[c]}</option>
              ))}
            </Listbox>
          </div>
        </div>

        <div>
          <label className="field-label">Location</label>
          <BuildingLevelRoomPicker projectId={projectId} hierarchy={hierarchy} value={place} onChange={setPlace} />
        </div>

        {!isEdit && (
          <div>
            <div className="flex items-center justify-between">
              <label className="field-label">Photos, videos and documents {photos.length > 0 ? `(${photos.length})` : ''}</label>
              <button
                type="button"
                className="text-xs text-accent-400 hover:text-accent-300"
                onClick={() => fileInputRef.current?.click()}
                disabled={mutation.isPending}
              >
                + Add file
              </button>
              <TakePhotoButton
                className="text-xs text-accent-400 hover:text-accent-300 ml-4"
                disabled={mutation.isPending}
                onPhoto={(file) => setPhotos((prev) => [...prev, { file, previewUrl: URL.createObjectURL(file) }])}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept={ISSUE_EVIDENCE_ACCEPT}
                // No `capture` attribute: that forces mobile browsers
                // straight into the camera with no option to pick an
                // existing photo. Leaving it off is what makes the browser
                // show its native action sheet (Camera / Photo Library / Files).
                multiple
                className="hidden"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []).map((file) => ({ file, previewUrl: URL.createObjectURL(file) }));
                  if (picked.length > 0) setPhotos((prev) => [...prev, ...picked]);
                  e.target.value = '';
                }}
              />
            </div>
            {photos.length === 0 && (
              <p className="text-xs text-ink-500 mt-2">{reality ? 'Optional: attach photos, videos or scanned documents as evidence. They stay with this issue; open one in Reality Capture to add it to the library.' : 'Optional: attach photos, videos or scanned documents as evidence. They’ll also appear in the project’s Captures tab.'}</p>
            )}
            {photos.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-2">
                {photos.map(({ file, previewUrl }, i) => (
                  <div key={`${file.name}-${i}`} className="relative w-16 h-16 rounded overflow-hidden border border-base-600 shrink-0">
                    {file.type.startsWith('image/')
                      ? <img src={encodeURI(previewUrl)} alt={file.name} className="w-full h-full object-cover" />
                      : <span className="w-full h-full flex items-center justify-center text-xs uppercase text-ink-300">{file.name.split('.').pop()}</span>}
                    <button
                      type="button"
                      onClick={() => setPhotos((prev) => {
                        URL.revokeObjectURL(prev[i].previewUrl);
                        return prev.filter((_, idx) => idx !== i);
                      })}
                      disabled={mutation.isPending}
                      className="absolute top-0 right-0 bg-base-900/80 text-ink-100 text-xs leading-none w-5 h-5 flex items-center justify-center rounded-bl"
                      aria-label={`Remove ${file.name}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="btn-secondary flex-1" disabled={mutation.isPending}>Cancel</button>
          <button type="button" onClick={() => mutation.mutate()} className="btn-primary flex-1" disabled={mutation.isPending}>
            {mutation.isPending
              ? uploadProgress
                ? `Uploading photo ${Math.min(uploadProgress.done + 1, uploadProgress.total)}/${uploadProgress.total}…`
                : 'Saving…'
              : isEdit ? 'Save changes' : 'Create issue'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
