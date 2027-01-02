// Link this building's model the way another one is already linked: preview first, then copy.
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { NexusModel } from '@engineeringos/types';
import { nexus } from '../../lib/api/nexus.api';
import { apiErrorMessage } from '../../lib/api/client';
import { showToast } from '../../store/toast.store';
import { Note, Section, useInput, useNexusAction } from './common';
import { Listbox } from '../../components/ui/Listbox';

export default function CopyLinks({ projectId, modelId, sources }: { projectId: string; modelId: string; sources: Array<NexusModel & { label: string }> }) {
  const [from, setFrom] = useState('');
  const find = useInput();
  const replace = useInput();
  // A source that has left the list is no longer chosen.
  const source = sources.some((m) => m.id === from) ? from : '';
  const body = () => ({ fromModelId: source, find: find.value.trim(), replace: replace.value.trim() });
  const preview = useMutation({
    mutationFn: (v: ReturnType<typeof body>) => nexus.copyLinks(projectId, modelId, { ...v, preview: true }),
    onError: (e) => showToast(apiErrorMessage(e), 'danger'),
  });
  // A preview is shown only for what is in the form now, however late it arrives.
  const asked = preview.variables;
  const now = body();
  const result = preview.data && asked && asked.fromModelId === now.fromModelId && asked.find === now.find && asked.replace === now.replace ? preview.data : null;
  const copy = useNexusAction(projectId, () => nexus.copyLinks(projectId, modelId, body()),
    (r) => { preview.reset(); return `Copied: ${r.activityLinks} activity links and ${r.boqLinks} BOQ links.`; });
  if (!sources.length) return null;
  return (
    <Section title="Copy links from another model">
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs">Copy from
            <Listbox aria-label="Copy from" className="field-input w-full sm:w-80" value={source} onChange={(e) => setFrom(e.target.value)}>
              <option value="">Choose a linked model…</option>
              {sources.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </Listbox>
          </label>
          <label className="text-xs">In its IDs, change<input placeholder="B01" maxLength={40} className="field-input w-24" value={find.value} onChange={(e) => find.set(e.target.value)} /></label>
          <label className="text-xs">to<input placeholder="B07" maxLength={40} className="field-input w-24" value={replace.value} onChange={(e) => replace.set(e.target.value)} /></label>
          <button type="button" className="btn btn-secondary" disabled={!source || preview.isPending || copy.isPending} onClick={() => preview.mutate(body())}>Preview</button>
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
