import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Listbox } from '../ui/Listbox';
import { apiErrorMessage } from '../../lib/api/client';
import { useThemeColors } from '../../lib/hooks/use-theme-colors';
import {
  setHumanAssessment, setHumanAssessmentByEntity, setMatrixOverride, getRiskByEntity, RISK_DRIVERS, RISK_DRIVER_LABELS,
  type Risk, type RiskDriver, type RiskMatrixDiscrepancy,
} from '../../lib/api/risk.api';
import { IMPACT_LABELS, MATRIX_LEVEL_LABELS, PROBABILITY_LABELS, matrixLevelColors } from './riskIntelLabels';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

// Progressive-disclosure Human Risk Assessment: Probability x Impact (brief
// sections 3-6, 42-43). A separate component (not inline in its callers)
// purely so its form state initializes from `risk`'s already-loaded values
// via plain useState lazy init; no useEffect sync needed, since the
// RiskDetailDrawer usage never mounts this before `risk` exists (see its
// own !risk guard). `risk` is nullable here specifically for the inline
// Issue/RFI/Snag widget (InlineRiskAssessment below): an item the automated
// engine hasn't flagged yet has no Risk row at all, but a human must still
// be able to record an assessment; nodeType/entityId are required in
// that case so the mutation can bootstrap one (setHumanAssessmentByEntity).
export function HumanAssessmentPanel({ projectId, risk, nodeType, entityId, onChanged }: {
  projectId: string;
  risk: (Risk & { discrepancy: RiskMatrixDiscrepancy | null }) | null;
  nodeType?: string; entityId?: string;
  onChanged: () => void;
}) {
  const MATRIX_LEVEL_COLORS = matrixLevelColors(useThemeColors());
  const [probability, setProbability] = useState(String(risk?.humanProbability ?? ''));
  const [impact, setImpact] = useState(String(risk?.humanImpact ?? ''));
  const [primaryDriver, setPrimaryDriver] = useState<RiskDriver | ''>(risk?.primaryDriver ?? '');
  const [secondaryDriver, setSecondaryDriver] = useState<RiskDriver | ''>(risk?.secondaryDriver ?? '');
  const [expanded, setExpanded] = useState(risk?.humanScore == null);

  const can = useProjectAccess(projectId);
  const mutation = useMutation({
    mutationFn: () => {
      const input = {
        probability: Number(probability), impact: Number(impact),
        primaryDriver: primaryDriver as RiskDriver, secondaryDriver: secondaryDriver || null,
      };
      return risk
        ? setHumanAssessment(projectId, risk.id, input)
        : setHumanAssessmentByEntity(projectId, nodeType!, entityId!, input);
    },
    onSuccess: () => { onChanged(); setExpanded(false); },
  });

  const acceptAiMutation = useMutation({
    mutationFn: () => setMatrixOverride(projectId, risk!.id, { decision: 'ACCEPT_AI' }),
    onSuccess: onChanged,
  });
  const keepHumanMutation = useMutation({
    mutationFn: () => setMatrixOverride(projectId, risk!.id, { decision: 'KEEP_HUMAN' }),
    onSuccess: onChanged,
  });

  const showDiscrepancyBanner = Boolean(risk?.discrepancy?.hasDiscrepancy && !risk.discrepancy.reviewed);

  // Client-side preview only, purely for immediate feedback while picking
  // values; the actually-persisted score/level always comes back from
  // the server response (see risk.humanScore/humanLevel above), never
  // computed here and trusted as the real answer.
  const previewScore = probability && impact ? Number(probability) * Number(impact) : null;
  const canSave = Boolean(probability && impact && primaryDriver);

  return (
    <div>
      <div className="flex items-center justify-between !mb-2">
        <div className="field-label !mb-0">Human Risk Assessment (Probability × Impact)</div>
        {can.riskManage && risk?.humanScore != null && (
          <button onClick={() => setExpanded((v) => !v)} className="text-xs text-blueprint hover:underline">
            {expanded ? 'Collapse' : 'Edit'}
          </button>
        )}
      </div>

      {showDiscrepancyBanner && risk && (
        <div className="panel p-4 mb-2 border border-warn/40 bg-warn/5 space-y-2">
          <p className="text-xs text-ink-100">
            <span className="font-semibold">Human and AI disagree:</span> human assessment is{' '}
            <span className="font-semibold" style={{ color: MATRIX_LEVEL_COLORS[risk.humanLevel!] }}>{MATRIX_LEVEL_LABELS[risk.humanLevel!]}</span>, AI score is{' '}
            <span className="font-semibold" style={{ color: MATRIX_LEVEL_COLORS[risk.aiLevel!] }}>{MATRIX_LEVEL_LABELS[risk.aiLevel!]}</span>
            {' '}({risk.discrepancy!.levelGap} level{risk.discrepancy!.levelGap === 1 ? '' : 's'} apart).
          </p>
          {can.riskManage && <div className="flex items-center gap-2 flex-wrap">
            <button onClick={() => keepHumanMutation.mutate()} disabled={keepHumanMutation.isPending} className="btn-secondary !px-2 !py-2 ">
              Keep Human Assessment
            </button>
            <button onClick={() => acceptAiMutation.mutate()} disabled={acceptAiMutation.isPending} className="btn-secondary !px-2 !py-2 ">
              Accept AI Assessment
            </button>
            <button onClick={() => setExpanded(true)} className="btn-secondary !px-2 !py-2 ">
              Update Assessment
            </button>
          </div>}
          {(acceptAiMutation.isError || keepHumanMutation.isError) && (
            <p className="field-error">{apiErrorMessage(acceptAiMutation.error ?? keepHumanMutation.error)}</p>
          )}
        </div>
      )}

      {risk?.matrixOverrideBy && risk.discrepancy?.hasDiscrepancy && (
        <p className="text-xs text-ink-500 mb-2">Discrepancy reviewed: {risk.matrixOverrideReason}</p>
      )}

      {risk?.humanScore != null && !expanded ? (
        <div className="flex items-center gap-4 flex-wrap text-sm">
          <span className="text-2xl font-semibold tabular-nums" style={{ color: MATRIX_LEVEL_COLORS[risk.humanLevel!] }}>{risk.humanScore}</span>
          <span className="text-xs text-ink-500">/ 25</span>
          <span className="px-2 py-0 rounded text-xs font-semibold" style={{ color: MATRIX_LEVEL_COLORS[risk.humanLevel!], backgroundColor: `${MATRIX_LEVEL_COLORS[risk.humanLevel!]}22` }}>
            {MATRIX_LEVEL_LABELS[risk.humanLevel!]}
          </span>
          {risk.primaryDriver && <span className="text-xs text-ink-500">Driver: {RISK_DRIVER_LABELS[risk.primaryDriver]}{risk.secondaryDriver ? ` / ${RISK_DRIVER_LABELS[risk.secondaryDriver]}` : ''}</span>}
        </div>
      ) : !can.riskManage ? (
        <p className="text-xs text-ink-500">Not assessed yet.</p>
      ) : (
        <div className="panel p-4 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Listbox aria-label="Probability" value={probability} onChange={(e) => setProbability(e.target.value)} className="field-input !py-2 text-xs">
              <option value="">Probability…</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{PROBABILITY_LABELS[n]}</option>)}
            </Listbox>
            <Listbox aria-label="Impact" value={impact} onChange={(e) => setImpact(e.target.value)} className="field-input !py-2 text-xs">
              <option value="">Impact…</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{IMPACT_LABELS[n]}</option>)}
            </Listbox>
            <Listbox aria-label="Primary driver" value={primaryDriver} onChange={(e) => setPrimaryDriver(e.target.value as RiskDriver)} className="field-input !py-2 text-xs">
              <option value="">Primary driver…</option>
              {RISK_DRIVERS.map((d) => <option key={d} value={d}>{RISK_DRIVER_LABELS[d]}</option>)}
            </Listbox>
            <Listbox aria-label="Secondary driver" value={secondaryDriver} onChange={(e) => setSecondaryDriver(e.target.value as RiskDriver)} className="field-input !py-2 text-xs">
              <option value="">Secondary driver (optional)…</option>
              {RISK_DRIVERS.map((d) => <option key={d} value={d}>{RISK_DRIVER_LABELS[d]}</option>)}
            </Listbox>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            {previewScore !== null ? (
              <span className="text-sm text-ink-300">
                Risk Score <span className="font-semibold tabular-nums">{previewScore}</span> / 25
              </span>
            ) : (
              <span className="text-xs text-ink-500">Select probability and impact to see the score.</span>
            )}
            <button onClick={() => mutation.mutate()} disabled={!canSave || mutation.isPending} className="btn-primary shrink-0 !px-4 !py-2 ml-auto">
              {mutation.isPending ? 'Saving…' : 'Save assessment'}
            </button>
          </div>
          {mutation.isError && <p className="field-error">{apiErrorMessage(mutation.error)}</p>}
        </div>
      )}

      {risk?.aiScore != null ? (
        <p className="text-xs text-ink-500 mt-2">
          AI score: <span className="font-semibold">{risk.aiScore}/25</span> ({risk.aiLevel ? MATRIX_LEVEL_LABELS[risk.aiLevel] : '—'})
          {risk.aiConfidence != null && ` · Confidence: ${risk.aiConfidence}%`}
        </p>
      ) : !risk && (
        <p className="text-xs text-ink-500 mt-2">No automated risk signals detected for this item yet. Your assessment will still be recorded.</p>
      )}
    </div>
  );
}

/**
 * Wires HumanAssessmentPanel into an Issue/RFI/Snag detail view (brief
 * sections 42-43): looks up the Risk for this entity (if any exists yet)
 * and lets the panel itself handle both the "already has a Risk" case and
 * the "nothing detected yet, bootstrap on save" case.
 */
export function InlineRiskAssessment({ projectId, nodeType, entityId }: { projectId: string; nodeType: 'issue' | 'rfi' | 'snag_item' | 'submittal' | 'ncr'; entityId: string }) {
  const queryClient = useQueryClient();
  const queryKey = ['risk-by-entity', projectId, nodeType, entityId];
  const riskQuery = useQuery({ queryKey, queryFn: () => getRiskByEntity(projectId, nodeType, entityId) });

  if (riskQuery.isLoading) return null;

  return (
    <HumanAssessmentPanel
      projectId={projectId}
      risk={riskQuery.data ?? null}
      nodeType={nodeType}
      entityId={entityId}
      onChanged={() => queryClient.invalidateQueries({ queryKey })}
    />
  );
}
