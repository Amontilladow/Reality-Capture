import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS,
  RFI_EXTERNAL_ACCESS_ACTIONS, RFI_EXTERNAL_ACCESS_ACTION_LABELS,
  type ProjectOrganizationSlot, type RfiExternalAccessAction,
} from '@engineeringos/types';
import aLink from 'react-useanimations/lib/link';
import aCopy from 'react-useanimations/lib/copy';
import { generateRfiExternalAccess, listRfiExternalAccess, revokeRfiExternalAccess } from '../../lib/api/rfi-external-access.api';
import type { ProjectOrganization } from '../../lib/api/projects.api';
import { apiErrorMessage } from '../../lib/api/client';
import { formatDateTime } from '../../lib/constants/issue-constants';
import { AnimatedButton } from '../ui/AnimatedIcon';
import { Listbox } from '../ui/Listbox';

/**
 * Generates and lists links that let a stakeholder with no account respond
 * to, review or comment on one RFI. No email is sent; the link is shown for
 * copy-paste.
 */
export function RfiExternalAccessPanel({ projectId, rfiId, organizations }: {
  projectId: string;
  rfiId: string;
  organizations: ProjectOrganization[];
}) {
  const queryClient = useQueryClient();
  const [extAction, setExtAction] = useState<RfiExternalAccessAction>('respond');
  const [extSlot, setExtSlot] = useState<ProjectOrganizationSlot>('ldc');
  const [extEmail, setExtEmail] = useState('');
  const [extName, setExtName] = useState('');
  const [extGeneratedUrl, setExtGeneratedUrl] = useState('');
  const queryKey = ['rfi-external-access', projectId, rfiId];

  const externalAccessQuery = useQuery({
    queryKey,
    queryFn: () => listRfiExternalAccess(projectId, rfiId),
  });

  const generateExternalAccessMutation = useMutation({
    mutationFn: () => generateRfiExternalAccess(projectId, rfiId, {
      organizationSlot: extSlot,
      action: extAction,
      recipientEmail: extEmail.trim(),
      recipientName: extName.trim() || undefined,
    }),
    onSuccess: (result) => {
      setExtGeneratedUrl(result.externalUrl);
      queryClient.invalidateQueries({ queryKey });
    },
  });

  const revokeExternalAccessMutation = useMutation({
    mutationFn: (accessId: string) => revokeRfiExternalAccess(projectId, rfiId, accessId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  });

  return (
    <section className="panel tick-frame p-6 space-y-4">
      <div className="field-label !mb-0">External access</div>
      <p className="text-xs text-ink-500">
        Generate a link for a stakeholder with no M4OS account (e.g. the Lead Design
        Consultant, PMC, or Client) to respond to, review, or comment on this one RFI.
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 items-end">
        <div>
          <div className="text-xs text-ink-500 mb-2">Action</div>
          <Listbox aria-label="External access action"
            className="field-input !py-2 text-xs"
            value={extAction}
            onChange={(e) => {
              const action = e.target.value as RfiExternalAccessAction;
              setExtAction(action);
              setExtSlot(action === 'review' ? 'client' : 'ldc');
            }}
          >
            {RFI_EXTERNAL_ACCESS_ACTIONS.map((a) => (
              <option key={a} value={a}>{RFI_EXTERNAL_ACCESS_ACTION_LABELS[a]}</option>
            ))}
          </Listbox>
        </div>
        <div>
          <div className="text-xs text-ink-500 mb-2">Organization</div>
          <Listbox aria-label="Organization slot"
            className="field-input !py-2 text-xs"
            value={extSlot}
            onChange={(e) => {
              const slot = e.target.value as ProjectOrganizationSlot;
              setExtSlot(slot);
              const org = organizations.find((o) => o.slot === slot);
              setExtEmail(org?.contactEmail ?? '');
              setExtName(org?.contactName ?? '');
            }}
          >
            {PROJECT_ORGANIZATION_SLOTS.map((slot) => (
              <option key={slot} value={slot}>{PROJECT_ORGANIZATION_SLOT_LABELS[slot]}</option>
            ))}
          </Listbox>
        </div>
        <div>
          <div className="text-xs text-ink-500 mb-2">Recipient email</div>
          <input
            type="email"
            className="field-input !py-2 text-xs"
            placeholder="name@company.com"
            value={extEmail}
            onChange={(e) => setExtEmail(e.target.value)}
          />
        </div>
        <div>
          <div className="text-xs text-ink-500 mb-2">Recipient name (optional)</div>
          <input
            className="field-input !py-2 text-xs"
            placeholder="Jane Doe"
            value={extName}
            onChange={(e) => setExtName(e.target.value)}
          />
        </div>
      </div>

      <AnimatedButton animation={aLink}
        onClick={() => generateExternalAccessMutation.mutate()}
        disabled={!extEmail.trim() || generateExternalAccessMutation.isPending}
        className="btn-primary !px-4 !py-2 "
      >
        {generateExternalAccessMutation.isPending ? 'Generating…' : 'Generate link'}
      </AnimatedButton>
      {generateExternalAccessMutation.isError && (
        <p className="field-error">{apiErrorMessage(generateExternalAccessMutation.error)}</p>
      )}
      {extGeneratedUrl && (
        <div className="flex items-center gap-2">
          <input readOnly className="field-input !py-2 text-xs font-mono" value={extGeneratedUrl} onFocus={(e) => e.target.select()} />
          <AnimatedButton animation={aCopy}
            onClick={() => navigator.clipboard.writeText(extGeneratedUrl)}
            className="btn-secondary !px-4 !py-2 shrink-0"
          >
            Copy
          </AnimatedButton>
        </div>
      )}
      {extGeneratedUrl && (
        <p className="text-xs text-ink-500">
          No email is sent automatically. Copy this link and paste it into an email or message to the recipient.
        </p>
      )}

      <div className="pt-2 border-t border-base-600 space-y-2">
        {(externalAccessQuery.data ?? []).length === 0 && (
          <p className="text-xs text-ink-500">No external access links generated yet.</p>
        )}
        {(externalAccessQuery.data ?? []).map((a) => {
          const isRevoked = Boolean(a.revokedAt);
          const isExpired = !isRevoked && new Date(a.expiresAt) <= new Date();
          const statusLabel = isRevoked ? 'Revoked' : isExpired ? 'Expired' : 'Active';
          const statusClass = isRevoked || isExpired ? 'bg-base-700 text-ink-500' : 'bg-ok/15 text-ok';
          return (
            <div key={a.id} className="flex items-center gap-2 text-xs flex-wrap bg-base-700/40 rounded px-4 py-2">
              <span className={`badge ${statusClass}`}>{statusLabel}</span>
              <span className="badge bg-base-600 text-ink-500">{PROJECT_ORGANIZATION_SLOT_LABELS[a.organizationSlot]}</span>
              <span className="text-ink-300">{RFI_EXTERNAL_ACCESS_ACTION_LABELS[a.action]}</span>
              <span className="text-ink-500">{a.recipientEmail}</span>
              <span className="ml-auto text-ink-500">Expires {formatDateTime(a.expiresAt)}</span>
              {!isRevoked && !isExpired && (
                <button
                  onClick={() => revokeExternalAccessMutation.mutate(a.id)}
                  disabled={revokeExternalAccessMutation.isPending}
                  className="text-danger hover:text-danger/80"
                >
                  Revoke
                </button>
              )}
            </div>
          );
        })}
        {revokeExternalAccessMutation.isError && <p className="field-error">{apiErrorMessage(revokeExternalAccessMutation.error)}</p>}
      </div>
    </section>
  );
}
