import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getProjectJoinCode, regenerateProjectJoinCode } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';

// This project's own join link. Someone who signs up with it waits for approval like any new account, and approval
// also adds them to THIS project. Replacing it cancels this project's link only; the company-wide link and the other
// projects' links keep working.
export function ProjectJoinLinkSection({ projectId, projectName }: { projectId: string; projectName?: string }) {
  const queryClient = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const queryKey = ['project-join-code', projectId];
  const codeQuery = useQuery({ queryKey, queryFn: () => getProjectJoinCode(projectId) });
  const regenerate = useMutation({
    mutationFn: () => regenerateProjectJoinCode(projectId),
    onSuccess: () => { setConfirming(false); return queryClient.invalidateQueries({ queryKey }); },
  });

  const code = codeQuery.data?.joinCode;
  const available = codeQuery.data?.available !== false;
  const link = code ? `${window.location.origin}/join-project?code=${code}` : null;

  async function copyLink() {
    if (!link) return;
    await navigator.clipboard.writeText(link);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-ink-100">Join link for {projectName ? `“${projectName}”` : 'this project'}</h3>
        <p className="text-xs text-ink-500 mt-2">
          This link belongs to this project only and never creates an account. A person who is already approved in your company
          signs in, opens it and asks to join; you confirm below and set their project role. Anyone else cannot register from it.
        </p>
      </div>

      {codeQuery.isLoading && <p className="text-sm text-ink-500">Loading…</p>}
      {!available && <p className="text-sm text-ink-500">Project join links will be available after the next system update. Until then, add people from the list above.</p>}

      {available && code && (
        <div className="flex flex-col sm:flex-row gap-2">
          <input readOnly value={link ?? ''} aria-label="Project join link" className="field-input flex-1 text-xs font-mono" onFocus={(e) => e.target.select()} />
          <button type="button" onClick={copyLink} className="btn-primary !px-4 !py-2 shrink-0">{copied ? 'Copied' : 'Copy link'}</button>
        </div>
      )}
      {available && !code && !codeQuery.isLoading && <p className="text-sm text-ink-500">No join link for this project yet.</p>}

      {regenerate.isError && <p className="field-error">{apiErrorMessage(regenerate.error)}</p>}

      {available && !codeQuery.isLoading && (confirming ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-300">
          <span>The current link for this project stops working. Other projects are not affected.</span>
          <button type="button" className="btn-primary !px-4 !py-2" disabled={regenerate.isPending} onClick={() => regenerate.mutate()}>
            {regenerate.isPending ? 'Working…' : 'Yes, replace it'}
          </button>
          <button type="button" className="btn-secondary !px-4 !py-2" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => (code ? setConfirming(true) : regenerate.mutate())}
          className={code ? 'text-xs text-ink-500 hover:text-ink-100 underline underline-offset-2' : 'btn-primary'}
          disabled={regenerate.isPending}
        >
          {code ? 'Replace this project’s link' : 'Create join link'}
        </button>
      ))}
    </div>
  );
}
