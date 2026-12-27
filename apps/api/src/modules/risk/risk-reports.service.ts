import { Injectable, Logger } from '@nestjs/common';
import { aiBriefingUnavailableReason } from '../ai-platform/providers/provider-errors';
import { DatabaseService } from '../../database/database.service';
import { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import { AiUsageService, AI_QUOTA_REACHED, type AiQuotaSubject } from '../ai-platform/usage/ai-usage.service';
import { renderRiskPdf, type RiskPdfTopRisk } from './risk-pdf.template';
import { errorMessage } from '../../common/exceptions/error-message';
import { RiskService } from './risk.service';
import { RiskAnalyticsService } from './risk-analytics.service';
import { isOpenRiskStatus, type RiskRow } from './risk-catalog';
import { buildRiskBriefingContext, buildRiskExplanationContext } from './risk-calculations';

/**
 * The risk management report (PDF) and the AI briefing/explanation
 * narratives, built from RiskService's risks and RiskAnalyticsService's
 * aggregates. Split out of RiskService, which keeps the scoring engine and
 * risk mutations.
 */
@Injectable()
export class RiskReportsService {
  private readonly logger = new Logger(RiskReportsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly risk: RiskService,
    private readonly analytics: RiskAnalyticsService,
    private readonly aiClient: AiClientService,
    private readonly aiUsage: AiUsageService,
  ) {}

  // ── Management report export (brief section 15) ─────────────────────────
  //
  // aiBriefing is the exact narrative text the caller already generated (and
  // the user already read) via generateAiBriefing() below; this method
  // never calls the AI itself, so the PDF can never show a different
  // narrative than what's on screen, and never blocks/slows PDF generation
  // on an LLM round trip. Omitted entirely, not replaced with a
  // placeholder, when the caller never generated one.
  async generatePdf(companyId: string, projectId: string, aiBriefing?: string): Promise<{ buffer: Buffer; filename: string }> {
    const [project, summary, topRisks, allRisks, byDiscipline, clusters, availability] = await Promise.all([
      this.db.withTenant(companyId, sql => sql<{ name: string; code: string | null }[]>`
        SELECT name, code FROM projects WHERE id = ${projectId} AND company_id = ${companyId}`).then(rows => rows[0]),
      this.analytics.getExecutiveSummary(companyId, projectId),
      this.analytics.getTopRisks(companyId, projectId, 10),
      this.risk.listRisks(companyId, projectId),
      this.analytics.getRiskByDiscipline(companyId, projectId),
      this.analytics.getRiskClusters(companyId, projectId),
      this.analytics.getDataAvailability(companyId, projectId),
    ]);

    const toRow = (r: RiskRow): RiskPdfTopRisk => ({
      title: r.title, category: r.category, discipline: r.discipline ?? undefined,
      score: r.score, level: r.level, status: r.status, trend: r.trend,
    });

    const register = allRisks.filter(r => isOpenRiskStatus(r.status)).map(toRow);

    const dataAvailabilityNotes = [
      `RFIs available: ${availability.rfisAvailable}`,
      `Issues available: ${availability.issuesAvailable}`,
      `Snag items available: ${availability.snagItemsAvailable}`,
      `QA inspections available: ${availability.qaInspectionsAvailable}`,
      `NCRs available: ${availability.qaqcRecordsAvailable}`,
      `Drawings available: ${availability.drawingsAvailable}`,
      `Submittals available: ${availability.submittalsAvailable}`,
      `BIM element relationships: ${availability.bimElementRelationships}`,
      `Programme data: ${availability.programmeData}`,
      `Procurement data: ${availability.procurementData}`,
    ];

    const buffer = await renderRiskPdf({
      projectName: project?.name ?? '—',
      projectCode: project?.code ?? undefined,
      generatedAt: new Date().toLocaleString('en-GB'),
      overallScore: summary.overallScore,
      overallLevel: summary.overallLevel,
      overallScoreTrendPct: summary.overallScoreTrendPct,
      criticalCount: summary.criticalCount,
      highCount: summary.highCount,
      increasingCount: summary.increasingCount,
      overdueCount: summary.overdueCount,
      totalOpenRisks: summary.totalOpenRisks,
      byDiscipline: byDiscipline.map(g => ({ label: g.discipline, count: g.count })),
      clusters: clusters.map(c => ({ location: c.location, connectedRiskCount: c.connectedRiskCount, averageScore: c.averageScore })),
      topRisks: topRisks.map(toRow),
      register,
      aiBriefing: aiBriefing?.trim() ? aiBriefing.trim() : undefined,
      dataAvailabilityNotes,
    });

    const date = new Date().toISOString().slice(0, 10);
    const filename = `${project?.code ?? 'project'}-risk-report-${date}.pdf`;

    return { buffer, filename };
  }

  // ── AI reasoning layer (brief sections 13, 21, 39) ──────────────────────
  //
  // The AI never computes a score, never decides a recommended action, and
  // never sees raw project data directly; it only receives a plain-text
  // context string built here from already-computed, real values (the same
  // risk/evidence/chain data the deterministic UI already shows) and turns
  // it into readable prose. If the AI service is unreachable or the LLM
  // call fails, this degrades to an explicit "unavailable" result rather
  // than a 500 or a fabricated narrative; the deterministic explanation/
  // recommendedAction on the Risk itself remain the ground truth either way.

  async generateAiBriefing(companyId: string, projectId: string, user: AiQuotaSubject): Promise<{ narrative: string } | { unavailable: true; reason: string }> {
    const [summary, topRisks, clusters] = await Promise.all([
      this.analytics.getExecutiveSummary(companyId, projectId),
      this.analytics.getTopRisks(companyId, projectId, 5),
      this.analytics.getRiskClusters(companyId, projectId),
    ]);
    if (summary.totalOpenRisks === 0) {
      return { unavailable: true, reason: 'No open risks to summarize yet.' };
    }
    const context = buildRiskBriefingContext(summary, topRisks, clusters);
    // Each call is a paid LLM request on RealityCapture's shared provider,
    // so it draws on the same per-role quota as the assistant.
    if (!(await this.aiUsage.checkAndReserve(user.id, user.companyRole)).allowed) {
      return { unavailable: true, reason: AI_QUOTA_REACHED };
    }
    try {
      const { narrative } = await this.aiClient.generateRiskBriefing(companyId, projectId, context);
      return { narrative };
    } catch (err) {
      this.logger.warn(`AI briefing generation failed: ${errorMessage(err)}`);
      await this.aiUsage.release(user.id);
      return { unavailable: true, reason: aiBriefingUnavailableReason(err) };
    }
  }

  async generateAiExplanation(companyId: string, projectId: string, riskId: string, user: AiQuotaSubject): Promise<{ narrative: string } | { unavailable: true; reason: string }> {
    const [risk, evidence, chain] = await Promise.all([
      this.risk.getRisk(companyId, riskId),
      this.risk.getEvidenceWithNodes(companyId, riskId),
      this.risk.getRiskChain(companyId, riskId),
    ]);
    const context = buildRiskExplanationContext(risk, evidence, chain);
    if (!(await this.aiUsage.checkAndReserve(user.id, user.companyRole)).allowed) {
      return { unavailable: true, reason: AI_QUOTA_REACHED };
    }
    try {
      const { narrative } = await this.aiClient.explainRisk(companyId, projectId, context);
      return { narrative };
    } catch (err) {
      this.logger.warn(`AI risk explanation failed: ${errorMessage(err)}`);
      await this.aiUsage.release(user.id);
      return { unavailable: true, reason: aiBriefingUnavailableReason(err, 'AI explanation') };
    }
  }
}
