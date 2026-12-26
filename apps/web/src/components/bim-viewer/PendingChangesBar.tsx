import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { saveModelEdits, getModelStatus, type BimModel } from '../../lib/api/bim.api';
import { apiErrorMessage } from '../../lib/api/client';
import { confirmDialog } from '../../store/confirm.store';
import { Modal } from '../ui/Modal';
import { describeEdit, toOperations, stageLabel, type PendingEdit } from './model-edits';
import { bimModelKeys } from '../../lib/query-keys';

// The unsaved-changes tray over the 3D view: how many changes are waiting,
// the full list with undo per change, and Save as a new version. After a
// save it follows the new version until it is ready to open.
export function PendingChangesBar({
  projectId, modelId, modelName, edits, onRemoveAt, onClear, onSelectGuid,
}: {
  projectId: string;
  modelId: string;
  modelName: string;
  edits: PendingEdit[];
  onRemoveAt: (index: number) => void;
  onClear: () => void;
  onSelectGuid: (guid: string) => void;
}) {
  const queryClient = useQueryClient();
  const [listOpen, setListOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState<BimModel | null>(null);

  const saveMutation = useMutation({
    mutationFn: () => saveModelEdits(projectId, modelId, toOperations(edits), note.trim() || undefined),
    onSuccess: (model) => {
      setSaved(model);
      setSaveOpen(false);
      setListOpen(false);
      setNote('');
      onClear();
      queryClient.invalidateQueries({ queryKey: bimModelKeys.list(projectId) });
    },
  });

  const statusQuery = useQuery({
    queryKey: ['bim-model-status', projectId, saved?.id],
    queryFn: () => getModelStatus(projectId, saved!.id),
    enabled: Boolean(saved),
    refetchInterval: (q) => (q.state.data && (q.state.data.status === 'ready' || q.state.data.status === 'failed') ? false : 2500),
  });

  if (saved) {
    const s = statusQuery.data;
    return (
      <div className="pointer-events-auto mx-auto w-full max-w-xl rounded-card border border-base-600 bg-base-900/95 p-4 text-sm text-ink-100 shadow-xl backdrop-blur">
        {s?.status === 'ready' ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span><span className="font-semibold">{saved.name}</span> is ready.</span>
            <div className="flex gap-2">
              <button type="button" className="btn-ghost text-sm" onClick={() => setSaved(null)}>Close</button>
              <Link to={`/projects/${projectId}/bim/${saved.id}`} className="btn-primary text-sm">Open new version</Link>
            </div>
          </div>
        ) : s?.status === 'failed' ? (
          <div className="space-y-2">
            <p className="text-danger">Saving {saved.name} failed: {s.processingError}</p>
            <div className="flex justify-end gap-2">
              <Link to={`/projects/${projectId}/bim`} className="btn-secondary text-sm">See details</Link>
              <button type="button" className="btn-ghost text-sm" onClick={() => setSaved(null)}>Close</button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <p>
              Saving <span className="font-semibold">{saved.name}</span>
              {s?.processingStage ? ` · ${stageLabel(s.processingStage)}` : ' · queued'}
              {s?.processingProgress ? ` · ${s.processingProgress}%` : ''}
            </p>
            <div className="h-1.5 w-full rounded-full bg-base-700">
              <div className="h-1.5 rounded-full bg-blueprint transition-all" style={{ width: `${Math.max(4, s?.processingProgress ?? 0)}%` }} />
            </div>
            <p className="text-xs text-ink-500">You can keep working. The original version stays as it is.</p>
          </div>
        )}
      </div>
    );
  }

  if (edits.length === 0) return null;

  return (
    <>
      <div className="pointer-events-auto mx-auto w-full max-w-xl rounded-card border border-warn/40 bg-base-900/95 text-sm text-ink-100 shadow-xl backdrop-blur">
        {listOpen && (
          <ul className="max-h-[40vh] space-y-2 overflow-y-auto border-b border-base-600 p-2">
            {edits.map((e, i) => (
              <li key={i} className="flex items-start justify-between gap-2 rounded px-2 py-2 hover:bg-base-800">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onSelectGuid(e.guid)}>
                  <span className="block truncate text-xs text-ink-500">{e.elementName ?? e.guid}</span>
                  <span className="block break-all">{describeEdit(e)}</span>
                </button>
                <button type="button" className="shrink-0 text-xs text-blueprint" onClick={() => onRemoveAt(i)}>Undo</button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2 p-2">
          <button type="button" className="flex-1 text-left font-medium" onClick={() => setListOpen((v) => !v)} aria-expanded={listOpen}>
            {edits.length} unsaved change{edits.length === 1 ? '' : 's'}
            <span className="ml-2 text-xs text-ink-500">{listOpen ? 'Hide list' : 'Show list'}</span>
          </button>
          <button
            type="button" className="btn-ghost text-sm"
            onClick={async () => { if (await confirmDialog({ message: `Discard ${edits.length} unsaved change${edits.length === 1 ? '' : 's'}?`, confirmLabel: 'Discard' })) onClear(); }}
          >
            Discard
          </button>
          <button type="button" className="btn-primary text-sm" onClick={() => setSaveOpen(true)}>Save as new version</button>
        </div>
      </div>

      <Modal open={saveOpen} onClose={() => setSaveOpen(false)} title="Save as a new version" eyebrow="BIM">
        <div className="space-y-4 text-sm">
          <p>
            {edits.length} change{edits.length === 1 ? '' : 's'} to <span className="font-semibold">{modelName}</span> will be written to a new IFC file.
            The current version and its file stay exactly as they are.
          </p>
          <label className="block text-xs text-ink-500">
            Note for this version (optional)
            <textarea className="field-input mt-2 w-full text-sm" rows={3} maxLength={500} dir="auto" value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: updated fire ratings after PMC comments" />
          </label>
          {saveMutation.isError && <p className="text-xs text-danger">{apiErrorMessage(saveMutation.error)}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setSaveOpen(false)}>Cancel</button>
            <button type="button" className="btn-primary" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              {saveMutation.isPending ? 'Saving…' : 'Save version'}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
