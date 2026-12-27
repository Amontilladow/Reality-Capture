import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SnagPriority } from '@engineeringos/types';
import { Modal } from '../ui/Modal';
import { createSnagItem, updateSnagItem, type SnagListItem } from '../../lib/api/snagging.api';
import type { ProjectMember, ProjectHierarchy } from '../../lib/api/projects.api';
import { SNAG_PRIORITIES, SNAG_PRIORITY_LABELS } from '../../lib/constants/snagging-constants';
import { apiErrorMessage } from '../../lib/api/client';
import { BuildingLevelRoomPicker, type HierarchySelection } from '../hierarchy/BuildingLevelRoomPicker';
import { Listbox } from '../ui/Listbox';
import { snagKeys } from '../../lib/query-keys';

export function SnagItemFormModal({
  open, onClose, projectId, members, hierarchy, snag, draftValues,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  members: ProjectMember[];
  hierarchy: ProjectHierarchy[];
  snag?: SnagListItem;
  // Prefill from the AI assistant's createSnagDraft tool (CTO spec sections
  // 9, 16-21): same Edit/Submit pattern as RfiFormModal/IssueFormModal:
  // the AI never writes directly, it only pre-fills this form for the user
  // to review and submit through the normal, already-authorized endpoint.
  draftValues?: { title?: string; description?: string; trade?: string; priority?: SnagPriority; dueDate?: string };
}) {
  const isEdit = Boolean(snag);
  const queryClient = useQueryClient();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [place, setPlace] = useState<HierarchySelection>({ buildingId: '', levelId: '', locationId: '' });
  const [trade, setTrade] = useState('');
  const [priority, setPriority] = useState<SnagPriority>('medium');
  const [assignedTo, setAssignedTo] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const d = !snag ? draftValues : undefined;
    setTitle(snag?.title ?? d?.title ?? '');
    setDescription(snag?.description ?? d?.description ?? '');
    setLocation(snag?.location ?? '');
    setPlace({
      buildingId: snag?.buildingId ?? '',
      levelId: snag?.levelId ?? '',
      locationId: snag?.locationId ?? '',
    });
    setTrade(snag?.trade ?? d?.trade ?? '');
    setPriority(snag?.priority ?? d?.priority ?? 'medium');
    setAssignedTo(snag?.assignedTo ?? '');
    setDueDate((snag?.dueDate ?? d?.dueDate)?.slice(0, 10) ?? '');
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- draftValues intentionally excluded: only applied on (re)open, not on every identity change
  }, [open, snag]);

  function reset() {
    setTitle(''); setDescription(''); setLocation('');
    setPlace({ buildingId: '', levelId: '', locationId: '' });
    setTrade('');
    setPriority('medium'); setAssignedTo(''); setDueDate(''); setError('');
  }

  const mutation = useMutation({
    mutationFn: () => {
      if (!title.trim()) throw new Error('Title is required.');
      if (isEdit && snag) {
        return updateSnagItem(projectId, snag.id, {
          title: title.trim(),
          description: description || undefined,
          location: location || undefined,
          buildingId: place.buildingId || undefined,
          levelId: place.levelId || undefined,
          locationId: place.locationId || undefined,
          trade: trade || undefined,
          priority,
          assignedTo: assignedTo || undefined,
          dueDate: dueDate ? new Date(dueDate).toISOString() : undefined,
        });
      }
      return createSnagItem(projectId, {
        title: title.trim(),
        description: description || undefined,
        location: location || undefined,
        buildingId: place.buildingId || undefined,
        levelId: place.levelId || undefined,
        locationId: place.locationId || undefined,
        trade: trade || undefined,
        priority,
        assignedTo: assignedTo || undefined,
        dueDate: dueDate ? new Date(dueDate).toISOString() : undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: snagKeys.all(projectId) });
      queryClient.invalidateQueries({ queryKey: snagKeys.summary(projectId) });
      if (isEdit && snag) queryClient.invalidateQueries({ queryKey: snagKeys.detail(projectId, snag.id) });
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
    <Modal open={open} onClose={handleClose} title={isEdit ? 'Edit snag item' : 'New snag item'}>
      <div className="space-y-4">
        {error && <p className="field-error">{error}</p>}

        <div>
          <label className="field-label" htmlFor="title">Title *</label>
          <input id="title" className="field-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Paint touch-up on corridor wall" />
        </div>

        <div>
          <label className="field-label" htmlFor="description">Description</label>
          <textarea id="description" className="field-input min-h-[72px]" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="location">Location</label>
            <input id="location" className="field-input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Level 2, Unit 204" />
          </div>
          <div>
            <label className="field-label" htmlFor="trade">Trade</label>
            <input id="trade" className="field-input" value={trade} onChange={(e) => setTrade(e.target.value)} placeholder="Painting, Electrical…" />
          </div>
        </div>

        <BuildingLevelRoomPicker projectId={projectId} hierarchy={hierarchy} value={place} onChange={setPlace} />

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="field-label" htmlFor="priority">Priority</label>
            <Listbox id="priority" className="field-input" value={priority} onChange={(e) => setPriority(e.target.value as SnagPriority)}>
              {SNAG_PRIORITIES.map((p) => (
                <option key={p} value={p}>{SNAG_PRIORITY_LABELS[p]}</option>
              ))}
            </Listbox>
          </div>
          <div>
            <label className="field-label" htmlFor="dueDate">Due date</label>
            <input id="dueDate" type="date" className="field-input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
        </div>

        <div>
          <label className="field-label" htmlFor="assignedTo">Assigned to</label>
          <Listbox id="assignedTo" className="field-input" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
            <option value="">Unassigned</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
            ))}
          </Listbox>
        </div>

        <div className="flex gap-2 pt-2">
          <button type="button" onClick={handleClose} className="btn-secondary flex-1" disabled={mutation.isPending}>Cancel</button>
          <button type="button" onClick={() => mutation.mutate()} className="btn-primary flex-1" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving…' : isEdit ? 'Save changes' : 'Create snag item'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
