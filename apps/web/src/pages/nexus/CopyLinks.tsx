// Link this building's model the way another one is already linked: preview first, then copy.
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { NexusCopyResult, NexusModel } from '@engineeringos/types';
import { nexus } from '../../lib/api/nexus.api';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { Note, Section, useInput, useNexusAction } from './common';

export default function CopyLinks({ projectId, modelId, sources }: { projectId: string; modelId: string; sources: Array<NexusModel & { label: string }> }) {
  const [from, setFrom] = useState('');
  const find = useInput();
  const replace = useInput();
  const body = () => ({ fromModelId: from, find: find.value.trim(), replace: replace.value.trim() });
  const [result, setResult] = useState<NexusCopyResult | null>(null);
  const preview = useMutation({
    mutationFn: () => nexus.copyLinks(projectId, modelId, { ...body(), preview: true }),
    onSuccess: setResult, onError: (e) => showToast(apiErrorMessage(e), 'danger'),
  });
  const copy = useNexusAction(projectId, () => nexus.copyLinks(projectId, modelId, body()),
    (r) => { setResult(null); return `Copied: ${r.activityLinks} activity links and ${r.boqLinks} BOQ links.`; });
  if (!sources.length) return null;
  return (
    <Section title="Copy links from another model">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs">Copy from
            <select className="field-input w-80" value={from} onChange={(e) => { setFrom(e.target.value); setResult(null); }}>
              <option value="">Choose a linked model…</option>
              {sources.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </label>
          <label className="text-xs">In its IDs, change<input placeholder="B01" maxLength={40} className="field-input w-24" value={find.value} onChange={(e) => { find.set(e.target.value); setResult(null); }} /></label>
          <label className="text-xs">to<input placeholder="B07" maxLength={40} className="field-input w-24" value={replace.value} onChange={(e) => { replace.set(e.target.value); setResult(null); }} /></label>
          <button type="button" className="btn btn-secondary" disabled={!from || preview.isPending} onClick={() => preview.mutate()}>Preview</button>
        </div>
        {!result ? <Note>Elements of the same type are linked the same way. Marked progress is never copied.</Note> : (
          <div className="space-y-2 text-sm">
            <p>{result.activityLinks} activity links and {result.boqLinks} BOQ links would be added. {result.unmatchedElements} element(s) have nothing to copy.</p>
            {result.mixedTypes > 0 && <p className="text-warn">{result.mixedTypes} element type(s) are linked in more than one way there, so they are left out. Link those by hand.</p>}
            {result.missing.length > 0 && <p className="text-warn">Not found after renaming: {result.missing.join(', ')}.</p>}
            <button type="button" className="btn btn-primary" disabled={copy.isPending || !(result.activityLinks + result.boqLinks)} onClick={() => copy.mutate(undefined)}>Copy links</button>
          </div>
        )}
      </div>
    </Section>
  );
}
