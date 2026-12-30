import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS, type ProjectOrganizationSlot } from '@engineeringos/types';
import { AnimatedButton } from '../../../components/ui/AnimatedIcon';
import aSend from 'react-useanimations/lib/send';
import { getRfiComments, addRfiComment } from '../../../lib/api/rfis.api';
import { formatDateTime } from '../../../lib/constants/issue-constants';
import { apiErrorMessage } from '../../../lib/api/client';
import { Listbox } from '../../../components/ui/Listbox';
import { auditKeys } from '../../../lib/query-keys';

/** Communication / clarifications thread, optionally tagged with the organization speaking. */
export function RfiCommentsSection({ projectId, rfiId }: { projectId: string; rfiId: string }) {
  const queryClient = useQueryClient();
  const [commentBody, setCommentBody] = useState('');
  const [commentOrgSlot, setCommentOrgSlot] = useState<ProjectOrganizationSlot | ''>('');

  const commentsQuery = useQuery({
    queryKey: ['rfi-comments', projectId, rfiId],
    queryFn: () => getRfiComments(projectId, rfiId),
  });

  const commentMutation = useMutation({
    mutationFn: () => addRfiComment(projectId, rfiId, {
      body: commentBody.trim(),
      organizationSlot: commentOrgSlot || undefined,
    }),
    onSuccess: () => {
      setCommentBody('');
      setCommentOrgSlot('');
      queryClient.invalidateQueries({ queryKey: ['rfi-comments', projectId, rfiId] });
      queryClient.invalidateQueries({ queryKey: auditKeys.rfiDetail(projectId) });
    },
  });

  return (
    <section className="panel tick-frame p-6 space-y-4">
      <div className="field-label">Communication / Clarifications ({commentsQuery.data?.length ?? 0})</div>
      <div className="space-y-2">
        {(commentsQuery.data ?? []).map((c) => (
          <div key={c.id} className="bg-base-700/40 rounded px-4 py-2 text-sm">
            <div className="flex items-center gap-2 text-xs text-ink-500 mb-2">
              <span className="font-medium text-ink-300">{c.userName ?? 'Someone'}</span>
              {c.organizationSlot && (
                <span className="badge bg-base-600 text-ink-500">{PROJECT_ORGANIZATION_SLOT_LABELS[c.organizationSlot]}</span>
              )}
              <span className="ml-auto">{formatDateTime(c.createdAt)}</span>
            </div>
            <p className="text-ink-100 whitespace-pre-wrap">{c.body}</p>
          </div>
        ))}
        {commentsQuery.isSuccess && commentsQuery.data?.length === 0 && (
          <p className="text-sm text-ink-500">No comments yet.</p>
        )}
      </div>

      <div className="flex flex-wrap gap-2 items-start pt-2">
        <Listbox aria-label="Comment as organization"
          className="field-input w-auto shrink-0"
          value={commentOrgSlot}
          onChange={(e) => setCommentOrgSlot(e.target.value as ProjectOrganizationSlot | '')}
          title="Speaking on behalf of…"
        >
          <option value="">No org tag</option>
          {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
            <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
          ))}
        </Listbox>
        <input
          className="field-input !w-auto flex-1 basis-40 min-w-0"
          placeholder="Add a comment…"
          value={commentBody}
          onChange={(e) => setCommentBody(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && commentBody.trim()) commentMutation.mutate(); }}
        />
        <AnimatedButton animation={aSend}
          onClick={() => commentMutation.mutate()}
          disabled={!commentBody.trim() || commentMutation.isPending}
          className="btn-primary !px-4 shrink-0"
        >
          Send
        </AnimatedButton>
      </div>
      {commentMutation.isError && <p className="field-error">{apiErrorMessage(commentMutation.error)}</p>}
    </section>
  );
}
