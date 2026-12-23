import type { UseMutationResult } from '@tanstack/react-query';
import { DashCard } from '../dash/Dash';
import { apiErrorMessage } from '../../lib/api/client';
import type { AiNarrativeResult, Risk, RiskCluster, RiskExecutiveSummary } from '../../lib/api/risk.api';
import { buildBriefing } from './riskIntelLabels';

// The written summary and the on-request AI briefing. The briefing mutation
// stays with the section, because the PDF export reuses its text.
export function RiskNarrativePanel({ summary, topRisks, clusters, aiBriefingMutation }: {
  summary: RiskExecutiveSummary;
  topRisks: Risk[] | undefined;
  clusters: RiskCluster[] | undefined;
  aiBriefingMutation: UseMutationResult<AiNarrativeResult, Error, void>;
}) {
  return (
    <>
      {summary.totalOpenRisks > 0 && (
        <DashCard title="Summary">
          <p className="text-sm text-ink-300 leading-relaxed">
            {buildBriefing(summary, topRisks ?? [], clusters ?? [])}
          </p>
        </DashCard>
      )}

      {summary.totalOpenRisks > 0 && (
        <DashCard
          title="AI briefing"
          aside={
            <button onClick={() => aiBriefingMutation.mutate()} disabled={aiBriefingMutation.isPending} className="btn-secondary">
              {aiBriefingMutation.isPending ? 'Generating…' : aiBriefingMutation.data ? 'Regenerate' : 'Generate'}
            </button>
          }
        >
          {aiBriefingMutation.isError && <p className="field-error">{apiErrorMessage(aiBriefingMutation.error)}</p>}
          {aiBriefingMutation.data && 'unavailable' in aiBriefingMutation.data && (
            <p className="text-sm text-ink-500 italic">{aiBriefingMutation.data.reason}</p>
          )}
          {aiBriefingMutation.data && 'narrative' in aiBriefingMutation.data && (
            <p className="text-sm text-ink-300 leading-relaxed">{aiBriefingMutation.data.narrative}</p>
          )}
          {!aiBriefingMutation.data && !aiBriefingMutation.isPending && (
            <p className="text-xs text-ink-500">An AI-written narrative of the summary, generated on request.</p>
          )}
        </DashCard>
      )}
    </>
  );
}
