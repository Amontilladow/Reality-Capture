import { useState } from 'react';
import { siteDrawingKeys } from '../../lib/query-keys';
import { useDocumentPermissions } from '../../lib/hooks/use-document-permissions';
import { apiErrorMessage } from '../../lib/api/client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listRevisionConflicts, resolveRevisionConflict, type RevisionConflict } from '../../lib/api/site-drawings.api';

const short = (h: string | null) => (h ? h.slice(0, 10) : 'n/a');

/**
 * Open revision conflicts: two different files claiming the same drawing number and revision. Both files are kept;
 * nothing is promoted or renamed automatically. An authorised reviewer keeps the stored file, or stores the incoming
 * one under a revision number THEY enter. The decision needs a note and is audited by the server.
 */
export function RevisionConflictsSection({ projectId }: { projectId: string }) {
  const q = useQuery({ queryKey: siteDrawingKeys.revisionConflicts(projectId), queryFn: () => listRevisionConflicts(projectId, 'OPEN') });
  const items = q.data ?? [];
  if (q.isLoading || items.length === 0) return null;
  return (
    <section className="space-y-4" aria-label="Revision conflicts" data-testid="revision-conflicts">
      <div>
        <h3 className="text-sm font-semibold text-ink-100">Revision conflicts ({items.length})</h3>
        <p className="text-xs text-ink-500 mt-2">Two different files claim the same drawing number and revision. Both are kept. Decide which one stands; nothing changes until you do.</p>
      </div>
      {items.map((c) => <ConflictRow key={c.id} projectId={projectId} conflict={c} />)}
    </section>
  );
}

function ConflictRow({ projectId, conflict: c }: { projectId: string; conflict: RevisionConflict }) {
  const queryClient = useQueryClient();
  const can = useDocumentPermissions(projectId);
  const [note, setNote] = useState('');
  const [label, setLabel] = useState('');
  const [mode, setMode] = useState<'KEEP_EXISTING' | 'ACCEPT_AS_REVISION'>('KEEP_EXISTING');
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => resolveRevisionConflict(projectId, c.id, { action: mode, note: note.trim(), revisionNumber: mode === 'ACCEPT_AS_REVISION' ? label.trim() : undefined }),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.revisionConflicts(projectId) });
      queryClient.invalidateQueries({ queryKey: siteDrawingKeys.list(projectId) });
    },
    onError: (e: unknown) => setError(apiErrorMessage(e)),
  });
  const ready = note.trim().length > 0 && (mode === 'KEEP_EXISTING' || label.trim().length > 0);
  return (
    <div className="panel p-4 space-y-4">
      <div className="text-sm text-ink-100">{c.drawingNumber} · Rev {c.revisionNumber} <span className="text-ink-500">· {c.drawingTitle}</span></div>
      <div className="grid gap-4 md:grid-cols-2 text-xs">
        <div className="bg-base-700/40 rounded px-4 py-2 space-y-2">
          <div className="text-ink-300 font-medium">Stored file</div>
          <div>Source: {c.existing.sourceProvider ?? 'unknown'}</div>
          <div>Fingerprint: {short(c.existing.contentHash)} · {c.existing.fileSizeBytes ?? 'n/a'} bytes</div>
        </div>
        <div className="bg-base-700/40 rounded px-4 py-2 space-y-2">
          <div className="text-ink-300 font-medium">Incoming file {c.incoming.hasStoredFile ? '(preserved)' : ''}</div>
          <div>Source: {c.incoming.sourceProvider ?? 'unknown'}{c.incoming.sourceFileId ? ` · ${c.incoming.sourceFileId}` : ''}</div>
          <div>Fingerprint: {short(c.incoming.contentHash)} · {c.incoming.fileSizeBytes ?? 'n/a'} bytes</div>
        </div>
      </div>
      {!can.approve ? <p className="text-xs text-ink-500">Waiting for someone who may approve drawings to decide.</p> : <>
      <fieldset className="space-y-2">
        <legend className="field-label">Decision</legend>
        <label className="flex items-center gap-2 text-xs text-ink-300"><input type="radio" name={`mode-${c.id}`} checked={mode === 'KEEP_EXISTING'} onChange={() => setMode('KEEP_EXISTING')} /> Keep the stored file; the incoming file stays on record only</label>
        <label className="flex items-center gap-2 text-xs text-ink-300"><input type="radio" name={`mode-${c.id}`} checked={mode === 'ACCEPT_AS_REVISION'} onChange={() => setMode('ACCEPT_AS_REVISION')} /> Store the incoming file as its own revision</label>
        {mode === 'ACCEPT_AS_REVISION' && (
          <div>
            <label className="field-label" htmlFor={`rc-label-${c.id}`}>Revision number for the incoming file</label>
            <input id={`rc-label-${c.id}`} className="field-input text-sm" value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
        )}
      </fieldset>
      <div>
        <label className="field-label" htmlFor={`rc-note-${c.id}`}>Reason for the decision (required, audited)</label>
        <textarea id={`rc-note-${c.id}`} className="field-input text-sm" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {error && <div role="alert" className="text-xs text-danger">{error}</div>}
      <button className="btn-primary" disabled={!ready || m.isPending} onClick={() => m.mutate()}>Record decision</button>
      </>}
    </div>
  );
}
