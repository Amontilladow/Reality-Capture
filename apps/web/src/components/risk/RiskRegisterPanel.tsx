import type { Dispatch, SetStateAction } from 'react';
import type { UseMutationResult } from '@tanstack/react-query';
import aTrash from 'react-useanimations/lib/trash2';
import { AnimatedButton } from '../ui/AnimatedIcon';
import { confirmDialog } from '../../store/confirm.store';
import { apiErrorMessage } from '../../lib/api/client';
import type { ProjectMember } from '../../lib/api/projects.api';
import type { Risk } from '../../lib/api/risk.api';
import { RiskRegisterTable } from './RiskRegisterTable';
import type { RegisterFilters } from './riskDisplay';

// Risk Register: the primary working area (brief section 4E), with the
// bulk-delete bar for the selected rows. Filters and selection belong to the
// section, so the KPI strip and the charts can drive them too.
export function RiskRegisterPanel({
  allRisks, members, ownerNames, filters, setFilters, openRisk, selectedRiskIds, setSelectedRiskIds, bulkDeleteRisksMutation, canDelete,
}: {
  allRisks: Risk[];
  members: ProjectMember[];
  ownerNames: Map<string, string>;
  filters: RegisterFilters;
  setFilters: (next: RegisterFilters) => void;
  openRisk: (riskId: string) => void;
  selectedRiskIds: Set<string>;
  setSelectedRiskIds: Dispatch<SetStateAction<Set<string>>>;
  bulkDeleteRisksMutation: UseMutationResult<{ deleted: number; failed: number }, Error, void>;
  canDelete: boolean;
}) {
  return (
    <>
      {canDelete && selectedRiskIds.size > 0 && (
        <div className="flex items-center gap-2 tick-frame panel px-4 py-2 mb-4">
          <span className="text-sm font-medium">{selectedRiskIds.size} selected</span>
          <AnimatedButton animation={aTrash} interaction="hover"
            onClick={async () => { if (await confirmDialog(`Delete ${selectedRiskIds.size} risk(s) and their entire graph/evidence trails? This cannot be undone.`)) bulkDeleteRisksMutation.mutate(); }}
            disabled={bulkDeleteRisksMutation.isPending}
            className="btn-danger !px-4 !py-2 text-sm ml-auto"
          >
            {bulkDeleteRisksMutation.isPending ? 'Deleting…' : 'Delete selected'}
          </AnimatedButton>
          {bulkDeleteRisksMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkDeleteRisksMutation.error)}</span>}
        </div>
      )}
      <RiskRegisterTable
        risks={allRisks}
        members={members}
        ownerNames={ownerNames}
        filters={filters}
        onFiltersChange={setFilters}
        onSelectRisk={openRisk}
        selectedIds={selectedRiskIds}
        onToggleSelect={(id) => setSelectedRiskIds((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id); else next.add(id);
          return next;
        })}
        onToggleSelectAll={(ids) => setSelectedRiskIds((prev) => {
          const allIn = ids.every((id) => prev.has(id));
          if (allIn) return new Set([...prev].filter((id) => !ids.includes(id)));
          return new Set([...prev, ...ids]);
        })}
      />
    </>
  );
}
