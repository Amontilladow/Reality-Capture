import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import aTrash from 'react-useanimations/lib/trash2';
import { AnimatedButton } from '../ui/AnimatedIcon';
import { confirmDialog } from '../../store/confirm.store';
import { Modal } from '../ui/Modal';
import { Listbox } from '../ui/Listbox';
import { apiErrorMessage } from '../../lib/api/client';
import type { ProjectMember } from '../../lib/api/projects.api';
import { useThemeColors } from '../../lib/hooks/use-theme-colors';
import { riskLevelColors, chartTooltipStyle } from '../../lib/chart-theme';
import {
  getRisk, getRiskChain, getRiskEvidence, getRiskHistory, overrideRisk, clearRiskOverride, setRiskStatus, getAiExplanation,
  assignRiskOwner, setRiskDueDate, deleteRisk, type RiskStatus,
} from '../../lib/api/risk.api';
import { dueDateTone, formatDueDate } from './riskDisplay';
import { LevelBadge, TrendIndicator } from './RiskBadges';
import { HumanAssessmentPanel } from './HumanAssessmentPanel';
import { STATUS_LABELS } from './riskIntelLabels';
import { useProjectAccess } from '../../lib/hooks/use-project-access';

export function RiskDetailDrawer({ projectId, riskId, members, onClose, onChanged, onViewGraph }: {
  projectId: string; riskId: string; members: ProjectMember[];
  onClose: () => void; onChanged: () => void; onViewGraph: (rootNodeId: string) => void;
}) {
  const themeColors = useThemeColors();
  const LEVEL_COLORS = riskLevelColors(themeColors);
  const TOOLTIP_STYLE = chartTooltipStyle(themeColors);
  const queryClient = useQueryClient();
  const riskQuery = useQuery({ queryKey: ['risk-detail', projectId, riskId], queryFn: () => getRisk(projectId, riskId) });
  const chainQuery = useQuery({ queryKey: ['risk-chain', riskId], queryFn: () => getRiskChain(projectId, riskId) });
  const evidenceQuery = useQuery({ queryKey: ['risk-evidence', riskId], queryFn: () => getRiskEvidence(projectId, riskId) });
  const historyQuery = useQuery({ queryKey: ['risk-history', riskId], queryFn: () => getRiskHistory(projectId, riskId) });

  const [overrideScore, setOverrideScore] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [dueDateInput, setDueDateInput] = useState('');

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['risk-detail', projectId, riskId] });
    onChanged();
  };

  const can = useProjectAccess(projectId);
  const overrideMutation = useMutation({
    mutationFn: () => overrideRisk(projectId, riskId, { score: overrideScore ? Number(overrideScore) : undefined, reason: overrideReason }),
    onSuccess: () => { invalidate(); setOverrideScore(''); setOverrideReason(''); },
  });
  const clearOverrideMutation = useMutation({ mutationFn: () => clearRiskOverride(projectId, riskId), onSuccess: invalidate });
  const statusMutation = useMutation({ mutationFn: (status: RiskStatus) => setRiskStatus(projectId, riskId, status), onSuccess: invalidate });
  const aiExplanationMutation = useMutation({ mutationFn: () => getAiExplanation(projectId, riskId) });
  const ownerMutation = useMutation({ mutationFn: (ownerId: string | null) => assignRiskOwner(projectId, riskId, ownerId), onSuccess: invalidate });
  const dueDateMutation = useMutation({ mutationFn: (dueDate: string | null) => setRiskDueDate(projectId, riskId, dueDate), onSuccess: invalidate });
  const deleteMutation = useMutation({
    mutationFn: () => deleteRisk(projectId, riskId),
    onSuccess: () => { onChanged(); onClose(); },
  });

  const risk = riskQuery.data;
  const tone = risk ? dueDateTone(risk) : 'none';

  return (
    <Modal open onClose={onClose} title={risk?.title ?? 'Risk detail'} wide>
      {!risk ? (
        <p className="text-sm text-ink-500">Loading…</p>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center gap-4 flex-wrap">
            <div>
              <div className="text-3xl font-semibold tabular-nums" style={{ color: LEVEL_COLORS[risk.level] }}>{risk.score}</div>
              <div className="text-xs text-ink-500">out of 100</div>
            </div>
            <LevelBadge level={risk.level} />
            <TrendIndicator trend={risk.trend} />
            <span className="text-xs text-ink-500">Confidence: {risk.confidenceLevel}</span>
            {risk.overrideScore !== undefined && risk.overrideScore !== null && (
              <span className="text-xs text-warn">User override active (automated: {risk.automatedScore})</span>
            )}
          </div>

          {risk.confidenceReason && (
            <p className="text-xs text-ink-500">Data-driven project risk assessment. Confidence reason: {risk.confidenceReason}</p>
          )}

          {/* Owner & due date: the two fields the KPI strip, Attention
              panel and Register all read; editable right here so assigning
              an owner or a deadline doesn't require a separate screen. */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="panel p-4">
              <div className="field-label !mb-2">Owner</div>
              <Listbox aria-label="Risk owner"
                value={risk.ownerId ?? ''}
                onChange={(e) => ownerMutation.mutate(e.target.value || null)}
                disabled={ownerMutation.isPending || !can.riskManage}
                className="field-input !py-2 text-xs"
              >
                <option value="">Unassigned</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
                ))}
              </Listbox>
            </div>
            <div className="panel p-4">
              <div className="flex items-center justify-between !mb-2">
                <div className="field-label !mb-0">Due date</div>
                {tone === 'overdue' && <span className="text-xs font-semibold text-danger">Overdue</span>}
              </div>
              {can.riskManage && (
                <div className="flex items-center gap-2">
                  <input
                    type="date"
                    value={dueDateInput || (risk.dueDate ? risk.dueDate.slice(0, 10) : '')}
                    onChange={(e) => setDueDateInput(e.target.value)}
                    className="field-input !py-2 text-xs flex-1"
                  />
                  <button
                    onClick={() => dueDateMutation.mutate(dueDateInput ? new Date(dueDateInput).toISOString() : null)}
                    disabled={dueDateMutation.isPending}
                    className="btn-secondary !px-2 !py-2 shrink-0"
                  >
                    Save
                  </button>
                  {risk.dueDate && (
                    <button onClick={() => { setDueDateInput(''); dueDateMutation.mutate(null); }} disabled={dueDateMutation.isPending} className="btn-ghost !px-2 !py-2 shrink-0">
                      Clear
                    </button>
                  )}
                </div>
              )}
              {risk.dueDate && <p className="text-xs text-ink-500 mt-2">Currently {formatDueDate(risk.dueDate)}</p>}
            </div>
          </div>

          {risk.explanation && (
            <div>
              <div className="field-label !mb-2">Why is this a risk?</div>
              <p className="text-sm text-ink-300">{risk.explanation}</p>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between !mb-2">
              <div className="field-label !mb-0">AI explanation</div>
              <button onClick={() => aiExplanationMutation.mutate()} disabled={aiExplanationMutation.isPending} className="btn-secondary !px-2 !py-2 ">
                {aiExplanationMutation.isPending ? 'Generating…' : aiExplanationMutation.data ? 'Regenerate' : 'Generate'}
              </button>
            </div>
            {aiExplanationMutation.isError && <p className="field-error">{apiErrorMessage(aiExplanationMutation.error)}</p>}
            {aiExplanationMutation.data && 'unavailable' in aiExplanationMutation.data && (
              <p className="text-sm text-ink-500 italic">{aiExplanationMutation.data.reason}</p>
            )}
            {aiExplanationMutation.data && 'narrative' in aiExplanationMutation.data && (
              <p className="text-sm text-ink-300">{aiExplanationMutation.data.narrative}</p>
            )}
            {!aiExplanationMutation.data && !aiExplanationMutation.isPending && (
              <p className="text-xs text-ink-500">Generate an AI-polished explanation, grounded in the same factors and evidence shown here.</p>
            )}
          </div>

          <div>
            <div className="field-label !mb-2">Risk factors</div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {(['probability', 'impact', 'exposure', 'dependency', 'urgency', 'recurrence'] as const).map((factor) => (
                <div key={factor} className="panel p-2 text-center">
                  <div className="text-xs text-ink-500 font-medium">{factor}</div>
                  <div className="text-sm font-semibold text-ink-100 tabular-nums">{risk[factor]}</div>
                </div>
              ))}
            </div>
          </div>

          {risk.recommendedAction && (
            <div>
              <div className="field-label !mb-2">Recommended action</div>
              <p className="text-sm text-ink-300">{risk.recommendedAction}</p>
            </div>
          )}

          <HumanAssessmentPanel projectId={projectId} risk={risk} onChanged={invalidate} />

          <button onClick={() => onViewGraph(risk.rootNodeId)} className="btn-secondary !px-2 !py-2 ">
            View in Risk Graph
          </button>

          {(chainQuery.data?.steps.length ?? 0) > 1 && (
            <div>
              <div className="field-label !mb-2">Risk chain</div>
              <div className="space-y-2">
                {(chainQuery.data?.steps ?? []).map((step, i) => (
                  <div key={step.nodeId} className="flex items-center gap-2 text-sm">
                    {i > 0 && <span className="text-ink-500">↓ {step.relationshipFromPrevious}{step.confidence !== null && step.confidence < 1 ? ` (inferred, ${Math.round((step.confidence ?? 0) * 100)}%)` : ''}</span>}
                    {i === 0 && <span className="text-ink-500 w-4" />}
                    <span className="text-ink-100">{step.label} <span className="text-ink-500 text-xs">({step.nodeType})</span></span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(evidenceQuery.data?.length ?? 0) > 0 && (
            <div>
              <div className="field-label !mb-2">Evidence</div>
              <ul className="space-y-2">
                {(evidenceQuery.data ?? []).map((e) => (
                  <li key={e.id} className="text-sm">
                    <EvidenceLink projectId={projectId} node={e.node} role={e.role} />
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <div className="field-label !mb-2">Status</div>
            <div className="flex items-center gap-2 flex-wrap">
              {(Object.keys(STATUS_LABELS) as RiskStatus[]).map((s) => (
                <button
                  key={s} onClick={() => statusMutation.mutate(s)} disabled={statusMutation.isPending || !can.riskManage}
                  className={`btn-secondary !px-2 !py-2 ${risk.status === s ? '!bg-blueprint/20 !text-blueprint' : ''}`}
                >
                  {STATUS_LABELS[s]}
                </button>
              ))}
            </div>
          </div>

          {can.riskManage && (
            <>
              <div>
                <div className="field-label !mb-2">Override</div>
                {risk.overrideScore !== undefined && risk.overrideScore !== null ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-ink-500">Override reason: {risk.overrideReason}</span>
                    <button onClick={() => clearOverrideMutation.mutate()} className="btn-secondary !px-2 !py-2 ">Clear override</button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 flex-wrap">
                    <input type="number" min={0} max={100} placeholder="Score" value={overrideScore} onChange={(e) => setOverrideScore(e.target.value)} className="field-input w-24 !py-2 text-xs" />
                    <input type="text" placeholder="Reason (required)" value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} className="field-input flex-1 !py-2 text-xs" />
                    <button
                      onClick={() => overrideMutation.mutate()}
                      disabled={overrideMutation.isPending || overrideReason.length < 3}
                      className="btn-secondary !px-2 !py-2 "
                    >
                      Apply override
                    </button>
                  </div>
                )}
              </div>

              <div>
                <div className="field-label !mb-2 !text-danger">Danger zone</div>
                <AnimatedButton animation={aTrash} interaction="hover"
                  onClick={async () => { if (await confirmDialog('Delete this risk and its entire graph/evidence trail? This cannot be undone.')) deleteMutation.mutate(); }}
                  disabled={deleteMutation.isPending}
                  className="btn-danger !px-4 !py-2 text-sm"
                >
                  {deleteMutation.isPending ? 'Deleting…' : 'Delete risk'}
                </AnimatedButton>
                {deleteMutation.isError && <p className="field-error mt-2">{apiErrorMessage(deleteMutation.error)}</p>}
              </div>
            </>
          )}

          {(historyQuery.data?.length ?? 0) > 1 && (
            <div>
              <div className="field-label !mb-2">History</div>
              <div style={{ width: '100%', height: 120 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={historyQuery.data}>
                    <XAxis dataKey="snapshotAt" tick={{ fill: themeColors['ink-500'], fontSize: 9 }} tickFormatter={(v) => new Date(v).toLocaleDateString()} />
                    <YAxis tick={{ fill: themeColors['ink-500'], fontSize: 10 }} domain={[0, 100]} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Bar dataKey="score" fill={themeColors.blueprint} radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

const EVIDENCE_LINK_ROUTE: Record<string, (projectId: string) => string> = {
  rfi: (pid) => `/projects/${pid}/rfis`,
  issue: (pid) => `/projects/${pid}/issues`,
  snag_item: (pid) => `/projects/${pid}/snagging`,
  qa_inspection: (pid) => `/projects/${pid}/reports`,
  drawing: (pid) => `/projects/${pid}/drawings`,
  bim_element: (pid) => `/projects/${pid}/bim`,
  submittal: (pid) => `/projects/${pid}/submittals`,
  ncr: (pid) => `/projects/${pid}/qaqc/ncr`,
};

function EvidenceLink({ projectId, node, role }: { projectId: string; node?: { nodeType: string; label: string }; role: string }) {
  if (!node) return null;
  const route = EVIDENCE_LINK_ROUTE[node.nodeType];
  const roleLabel = role.replace(/_/g, ' ').toLowerCase();
  if (!route) {
    return <span className="text-ink-300">{node.label} <span className="text-ink-500 text-xs">({roleLabel})</span></span>;
  }
  return (
    <Link to={route(projectId)} className="text-blueprint hover:underline">
      {node.label} <span className="text-ink-500 text-xs">({roleLabel})</span>
    </Link>
  );
}
