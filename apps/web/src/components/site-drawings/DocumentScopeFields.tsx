import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Listbox } from '../ui/Listbox';
import { apiErrorMessage } from '../../lib/api/client';
import {
  DOCUMENT_CATEGORY_RULES, DISCIPLINE_TAB_LABELS,
  type DocumentCategory, type DisciplineTab, type ContractorPartyType,
} from '../../lib/api/site-drawings.api';
import { listProjectContractors, createProjectContractor } from '../../lib/api/project-contractors.api';
import { projectKeys } from '../../lib/query-keys';

// Projects Documents Hub: the discipline tab, the submission type (Method Statements only) and the contractor of a
// document outside Site Drawings. Shared by the single upload, the package import and the contractor move, so the
// three always ask the same way. Only active contractors of the right party type are offered (the server checks
// again); a new one can be added inline, as a project organisation record.
export function DocumentScopeFields({
  projectId, enabled, category, docTab, onDocTab, submissionType, onSubmissionType, contractorId, onContractor,
  showDiscipline = true, idPrefix = 'sd', onTypingNewContractor,
}: {
  projectId: string; enabled: boolean; category: DocumentCategory;
  docTab: DisciplineTab | null; onDocTab: (t: DisciplineTab) => void;
  submissionType: ContractorPartyType | ''; onSubmissionType: (p: ContractorPartyType) => void;
  contractorId: string; onContractor: (id: string) => void;
  showDiscipline?: boolean; idPrefix?: string;
  // Tells the form when a contractor name is typed but not yet added, so it can say why it cannot continue.
  onTypingNewContractor?: (typing: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const rule = DOCUMENT_CATEGORY_RULES[category];
  const partyType: ContractorPartyType | null = rule.fixedPartyType ?? (submissionType || null);
  const [newContractor, setNewContractorState] = useState<string | null>(null);
  const setNewContractor = (v: string | null) => { setNewContractorState(v); onTypingNewContractor?.(v !== null); };

  const contractorsQuery = useQuery({
    queryKey: projectKeys.contractors(projectId, partyType),
    queryFn: () => listProjectContractors(projectId, partyType!),
    enabled: enabled && category !== 'SITE_DRAWING' && Boolean(partyType),
  });
  const addContractor = useMutation({
    mutationFn: (name: string) => createProjectContractor(projectId, partyType!, name),
    onSuccess: (c) => {
      queryClient.invalidateQueries({ queryKey: projectKeys.contractors(projectId) });
      onContractor(c.id);
      setNewContractor(null);
    },
  });

  if (category === 'SITE_DRAWING') return null;
  return (
    <>
      {showDiscipline && (
        <div>
          <span className="field-label" id={`${idPrefix}-doc-discipline`}>Discipline</span>
          <div role="radiogroup" aria-labelledby={`${idPrefix}-doc-discipline`} className="flex gap-2 flex-wrap">
            {rule.disciplines.map((t) => (
              <button key={t} type="button" role="radio" aria-checked={docTab === t} onClick={() => onDocTab(t)}
                className={`rounded-full px-4 py-2 text-xs font-semibold ring-1 ring-inset ${docTab === t ? 'bg-blueprint/15 text-ink-100 ring-blueprint' : 'text-ink-300 ring-base-600 hover:text-ink-100'}`}>
                {DISCIPLINE_TAB_LABELS[t]}
              </button>
            ))}
          </div>
        </div>
      )}
      {!rule.fixedPartyType && (
        <div>
          <span className="field-label" id={`${idPrefix}-submission`}>Submission type</span>
          <div role="radiogroup" aria-labelledby={`${idPrefix}-submission`} className="flex gap-2 flex-wrap">
            {(['main_contractor', 'subcontractor'] as const).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={submissionType === p}
                onClick={() => { onSubmissionType(p); setNewContractor(null); }}
                className={`rounded-full px-4 py-2 text-xs font-semibold ring-1 ring-inset ${submissionType === p ? 'bg-blueprint/15 text-ink-100 ring-blueprint' : 'text-ink-300 ring-base-600 hover:text-ink-100'}`}>
                {p === 'main_contractor' ? 'Main Contractor' : 'Subcontractor'}
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        <label className="field-label" htmlFor={`${idPrefix}-contractor`}>{partyType === 'main_contractor' ? 'Main contractor' : partyType === 'subcontractor' ? 'Subcontractor' : 'Contractor'}</label>
        {newContractor === null ? (
          <Listbox id={`${idPrefix}-contractor`} className="field-input" value={contractorId} disabled={!partyType}
            onChange={(e) => { if (e.target.value === '__new__') setNewContractor(''); else onContractor(e.target.value); }}>
            <option value="">{partyType ? 'Choose the contractor…' : 'Choose the submission type first'}</option>
            {(contractorsQuery.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            {partyType && <option value="__new__">+ Add a contractor…</option>}
          </Listbox>
        ) : (
          <div className="flex gap-2">
            <input id={`${idPrefix}-contractor`} className="field-input" autoFocus placeholder="Contractor name" value={newContractor} onChange={(e) => setNewContractor(e.target.value)} />
            <button type="button" className="btn-secondary !px-4" disabled={!newContractor.trim() || addContractor.isPending} onClick={() => addContractor.mutate(newContractor.trim())}>
              {addContractor.isPending ? 'Adding…' : 'Add'}
            </button>
            <button type="button" className="btn-ghost !px-2" onClick={() => setNewContractor(null)}>Cancel</button>
          </div>
        )}
        {addContractor.isError && <p className="field-error">{apiErrorMessage(addContractor.error)}</p>}
      </div>
    </>
  );
}
