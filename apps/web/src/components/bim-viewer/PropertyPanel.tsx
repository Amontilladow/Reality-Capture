import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BimElementDetail } from '../../lib/api/bim.api';
import {
  getCapturesForElement, getIssuesForElement, createPinForElement,
} from '../../lib/api/bim.api';
import { updateLocation, convertPinToSnag } from '../../lib/api/projects.api';
import type { ProjectPinResult } from '../../lib/api/drawings.api';
import { PinSearch } from './PinSearch';
import { STATUS_LABELS, STATUS_BADGE_CLASS, PRIORITY_LABELS, PRIORITY_BADGE_CLASS, formatDateTime } from '../../lib/constants/issue-constants';
import type { IssueStatus, IssuePriority } from '@engineeringos/types';
import { apiErrorMessage } from '../../lib/api/client';
import { bimKeys, pinKeys } from '../../lib/query-keys';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-base-600 py-4">
      <h4 className="mb-2 text-xs font-semibold text-ink-500">{title}</h4>
      {children}
    </div>
  );
}

function KeyValueRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-2 py-0 text-sm">
      <span className="text-ink-500">{label}</span>
      <span className="text-right text-ink-100">{value}</span>
    </div>
  );
}

export function PropertyPanel({
  element,
  loading,
  projectId,
  onRaiseIssue,
  editSlot,
  siteHref,
}: {
  element: BimElementDetail | null;
  loading: boolean;
  projectId: string;
  onRaiseIssue: () => void;
  /** Opens Compare with site with this element selected. */
  siteHref?: string;
  /** Edit mode: shown in place of the read-only Element and Properties sections. */
  editSlot?: React.ReactNode;
}) {
  const queryClient = useQueryClient();
  const [pickingPin, setPickingPin] = useState(false);
  const [creatingPin, setCreatingPin] = useState(false);
  const [newPinName, setNewPinName] = useState('');

  const capturesQuery = useQuery({
    queryKey: ['bim-element-captures', projectId, element?.id],
    queryFn: () => getCapturesForElement(projectId, element!.id),
    enabled: Boolean(element),
  });

  const issuesQuery = useQuery({
    queryKey: ['bim-element-issues', element?.id],
    queryFn: () => getIssuesForElement(element!.id),
    enabled: Boolean(element),
  });

  const pinLinkMutation = useMutation({
    mutationFn: (pin: ProjectPinResult | null) =>
      updateLocation(
        projectId,
        pin ? pin.locationId : element!.linkedPin!.locationId,
        { elementId: pin ? element!.id : null },
      ),
    onSuccess: () => {
      setPickingPin(false);
      queryClient.invalidateQueries({ queryKey: bimKeys.elementsByGuid() });
      queryClient.invalidateQueries({ queryKey: pinKeys.all(projectId) });
    },
  });

  const can = useProjectAccess(projectId);
  const createPinMutation = useMutation({
    mutationFn: () => createPinForElement(projectId, element!.id, newPinName.trim() || 'Untitled pin'),
    onSuccess: () => {
      setCreatingPin(false);
      setNewPinName('');
      queryClient.invalidateQueries({ queryKey: bimKeys.elementsByGuid() });
      queryClient.invalidateQueries({ queryKey: pinKeys.all(projectId) });
    },
  });

  const convertToSnagMutation = useMutation({
    mutationFn: () => convertPinToSnag(projectId, element!.linkedPin!.locationId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: bimKeys.elementsByGuid() });
      queryClient.invalidateQueries({ queryKey: pinKeys.all(projectId) });
      // The converted issue is deleted server-side, so the "Open issues"
      // section (fed by this key) needs to refetch too, or it keeps
      // showing the now-gone issue until some unrelated remount/refocus.
      queryClient.invalidateQueries({ queryKey: ['bim-element-issues', element?.id] });
    },
  });

  const failed = [createPinMutation, pinLinkMutation, convertToSnagMutation].find((m) => m.isError);

  if (loading) {
    return <p className="p-4 text-sm text-ink-500">Loading properties…</p>;
  }
  if (!element) {
    return <p className="p-4 text-sm text-ink-500">Select an element in the viewer or spatial tree to inspect it.</p>;
  }

  // element.properties is normally a plain object (the API decodes the
  // bim_elements.properties JSONB column into one automatically), but a
  // small number of elements have it stored as a JSON-encoded STRING
  // instead (a data artifact from how/when they were processed; see
  // ifc-repository.service.ts's insertElementsBatch). Object.entries() on
  // a raw string walks its characters by index, which renders as garbage
  // numbered rows, so unwrap that case defensively rather than trusting
  // the stored shape.
  let rawProperties: unknown = element.properties;
  if (typeof rawProperties === 'string') {
    try {
      rawProperties = JSON.parse(rawProperties);
    } catch {
      rawProperties = {};
    }
  }
  const propertyEntries = Object.entries((rawProperties && typeof rawProperties === 'object' ? rawProperties : {}) as Record<string, unknown>)
    // __type / __typePsets are bookkeeping keys for the editor, not IFC properties.
    .filter(([k, v]) => v !== null && v !== undefined && !k.startsWith('__') && !/^(qto_|[^.]*quantit)/i.test(k));
  const description = propertyEntries.find(([k]) => k.toLowerCase() === 'description')?.[1];
  const storey = element.spatialNodeName && element.spatialNodeName !== 'Undefined' ? element.spatialNodeName : null;

  return (
    <div className="overflow-y-auto p-4">
      <div className="space-y-2 pb-4">
        <div>
          <p className="break-words text-base font-semibold">{element.ifcName ?? element.ifcType.replace('IFC', '')}</p>
          <p className="break-words text-xs text-ink-500">{[description ? String(description) : null, element.ifcType.replace('IFC', ''), storey].filter(Boolean).join(' · ')}</p>
        </div>

        {siteHref && !editSlot && <Link to={siteHref} className="btn-primary flex w-full items-center justify-center text-sm">View on site</Link>}
        {can.issuesCreate && (
          <button onClick={onRaiseIssue} className="btn-secondary w-full text-sm">
            + Raise an issue here
          </button>
        )}

        {pickingPin ? (
          <div className="space-y-2">
            <PinSearch projectId={projectId} onSelect={(pin) => pinLinkMutation.mutate(pin)} />
            <button
              type="button"
              onClick={() => setPickingPin(false)}
              className="w-full text-center text-xs text-ink-500 hover:text-ink-100"
            >
              Cancel
            </button>
          </div>
        ) : element.linkedPin ? (
          <div className="space-y-2 rounded border border-base-600 px-4 py-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 text-sm">
                <span className="text-ink-500">Linked pin: </span>
                <span className="font-medium text-ink-100">{element.linkedPin.name || 'Untitled pin'}</span>
              </div>
              {can.bimEdit && (
                <div className="flex shrink-0 gap-2 text-xs">
                  <button type="button" onClick={() => setPickingPin(true)} className="text-blueprint hover:text-blueprint">
                    Change
                  </button>
                  <button
                    type="button"
                    disabled={pinLinkMutation.isPending}
                    onClick={() => pinLinkMutation.mutate(null)}
                    className="text-danger hover:text-danger"
                  >
                    Unlink
                  </button>
                </div>
              )}
            </div>
            {element.linkedPin.linkedRecord?.type === 'issue' && (
              <div className="flex items-center gap-4 text-xs">
                <Link to={`/projects/${projectId}/issues?issueId=${element.linkedPin.linkedRecord.id}`} className="text-blueprint hover:text-blueprint">
                  View in Issues
                </Link>
                {can.snagsCreate && (
                  <button
                    type="button"
                    onClick={() => convertToSnagMutation.mutate()}
                    disabled={convertToSnagMutation.isPending}
                    className="text-ink-300 hover:text-ink-100"
                  >
                    {convertToSnagMutation.isPending ? 'Converting…' : 'Mark as snag'}
                  </button>
                )}
              </div>
            )}
            {element.linkedPin.linkedRecord?.type === 'snag' && (
              <div className="text-xs">
                <Link to={`/projects/${projectId}/snagging?snagId=${element.linkedPin.linkedRecord.id}`} className="text-blueprint hover:text-blueprint">
                  View in Snagging
                </Link>
              </div>
            )}
          </div>
        ) : creatingPin ? (
          <div className="space-y-2">
            <input
              autoFocus
              className="field-input w-full text-sm"
              placeholder="New pin name"
              value={newPinName}
              onChange={(e) => setNewPinName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') createPinMutation.mutate();
                if (e.key === 'Escape') { setCreatingPin(false); setNewPinName(''); }
              }}
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => createPinMutation.mutate()}
                disabled={createPinMutation.isPending}
                className="btn-primary flex-1 "
              >
                {createPinMutation.isPending ? 'Creating…' : 'Create pin'}
              </button>
              <button
                type="button"
                onClick={() => { setCreatingPin(false); setNewPinName(''); }}
                className="btn-ghost flex-1 "
              >
                Cancel
              </button>
            </div>
            <p className="text-xs text-ink-500">
              Creates the pin here, with no floor-plan position yet. Place it on a drawing later from the Floor Plans page.
            </p>
          </div>
        ) : can.bimEdit && (
          <div className="flex gap-2">
            <button onClick={() => setPickingPin(true)} className="btn-ghost flex-1 text-xs">
              + Link to a pin
            </button>
            <button onClick={() => setCreatingPin(true)} className="btn-ghost flex-1 text-xs">
              + Create new pin
            </button>
          </div>
        )}
        {failed && <p role="alert" className="field-error mt-2">{apiErrorMessage(failed.error)}</p>}
      </div>

      {editSlot && <div className="border-b border-base-600 py-4">{editSlot}</div>}

      {(issuesQuery.data?.length ?? 0) > 0 && (
      <Section title={`Open issues${issuesQuery.data ? ` (${issuesQuery.data.length})` : ''}`}>
        {issuesQuery.data && issuesQuery.data.length > 0 && (
          <ul className="space-y-2">
            {issuesQuery.data.map((issue) => (
              <li key={issue.id} className="text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-ink-500">{issue.issueNumber}</span>
                  <div className="flex gap-2">
                    <span className={`rounded px-2 py-0 text-xs font-medium ${STATUS_BADGE_CLASS[issue.status as IssueStatus] ?? 'bg-base-800 text-ink-300'}`}>
                      {STATUS_LABELS[issue.status as IssueStatus] ?? issue.status}
                    </span>
                    <span className={`rounded px-2 py-0 text-xs font-medium ${PRIORITY_BADGE_CLASS[issue.priority as IssuePriority] ?? 'bg-base-800 text-ink-300'}`}>
                      {PRIORITY_LABELS[issue.priority as IssuePriority] ?? issue.priority}
                    </span>
                  </div>
                </div>
                <div className="text-ink-100">{issue.title}</div>
                {issue.assignedToName && <div className="text-xs text-ink-500">Assigned: {issue.assignedToName}</div>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      )}

      {(capturesQuery.data?.length ?? 0) > 0 && (
      <Section title={`Photos${capturesQuery.data ? ` (${capturesQuery.data.length})` : ''}`}>
        {capturesQuery.data && capturesQuery.data.length > 0 && (
          <ul className="space-y-2">
            {capturesQuery.data.map((c) => (
              <li key={c.id} className="text-sm">
                <div className="text-ink-100">{c.title || 'Untitled capture'}</div>
                <div className="text-xs text-ink-500">
                  {formatDateTime(c.capturedAt)}
                  {c.capturedByName ? ` · ${c.capturedByName}` : ''}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      )}

      <details className="py-4">
        <summary className="cursor-pointer text-xs font-semibold text-ink-500">Design data</summary>
        <Section title="Element">
          <KeyValueRow label="GUID" value={<span className="break-all font-mono text-xs">{element.ifcGuid}</span>} />
          {element.spatialNodeName && (
            <KeyValueRow label="Location" value={`${element.spatialNodeName} (${element.spatialNodeType?.replace('IFC', '')})`} />
          )}
        </Section>

      {!editSlot && propertyEntries.length > 0 && (
        <Section title="Properties">
          {propertyEntries.map(([key, value]) => (
            <KeyValueRow key={key} label={key} value={String(value)} />
          ))}
        </Section>
      )}

      {element.materials.length > 0 && (
        <Section title="Materials">
          {element.materials.map((m, i) => (
            <KeyValueRow key={i} label={m.category ?? 'Material'} value={m.name} />
          ))}
        </Section>
      )}

      {element.classifications.length > 0 && (
        <Section title="Classifications">
          {element.classifications.map((c, i) => (
            <KeyValueRow key={i} label={c.system} value={[c.code, c.name].filter(Boolean).join(', ') || 'None'} />
          ))}
        </Section>
      )}
      </details>
    </div>
  );
}
