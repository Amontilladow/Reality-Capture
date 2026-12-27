import { Injectable, NotFoundException } from '@nestjs/common';
import type { RiskLevel, RiskStatus, RiskNodeType } from '@engineeringos/types';
import { DatabaseService } from '../../database/database.service';
import { RiskGraphService, type GraphNodeRow } from './risk-graph.service';
import { ScoringService } from './scoring.service';
import { RiskService } from './risk.service';
import { isOpenRiskStatus, type RiskExecutiveSummary, type RiskRow } from './risk-catalog';
import { computeProjectRiskIndex, computeRiskIndexTrend, classifyRiskMovement } from './risk-calculations';

/**
 * Read-only Reports-tab analytics and Risk Graph queries over what
 * RiskService's scoring pipeline has already persisted: the executive
 * summary, top/emerging risks, discipline/location/cluster breakdowns,
 * trend and movement, the project graph and data availability. Split out
 * of RiskService, which keeps the scoring engine and risk mutations.
 */
@Injectable()
export class RiskAnalyticsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly graph: RiskGraphService,
    private readonly scoring: ScoringService,
    private readonly risk: RiskService,
  ) {}

  // ── Reports tab aggregations (brief sections 19-27, 32-33) ──────────────

  /** Executive Risk Summary (section 20) + AI-briefing-grounding data (section 21). */
  async getExecutiveSummary(companyId: string, projectId: string): Promise<RiskExecutiveSummary> {
    const risks = await this.risk.listRisks(companyId, projectId);
    const openRisks = risks.filter(r => isOpenRiskStatus(r.status));

    const overallScore = computeProjectRiskIndex(openRisks);
    const overallLevel = this.scoring.levelForScore(overallScore);

    const sevenDaysAgo = new Date(Date.now() - 7 * 86400000);
    let overallScoreTrendPct: number | null = null;
    if (openRisks.length > 0) {
      const priorScores = await this.db.withTenant(companyId, sql => sql<{ riskId: string; score: number }[]>`
        SELECT DISTINCT ON (risk_id) risk_id, score FROM risk_snapshots
        WHERE risk_id = ANY(${openRisks.map(r => r.id)}) AND snapshot_at <= ${sevenDaysAgo.toISOString()}
        ORDER BY risk_id, snapshot_at DESC`);
      if (priorScores.length >= Math.ceil(openRisks.length * 0.5)) {
        const priorAvg = priorScores.reduce((sum, r) => sum + r.score, 0) / priorScores.length;
        overallScoreTrendPct = priorAvg > 0 ? Math.round(((overallScore - priorAvg) / priorAvg) * 100) : null;
      }
    }

    // Open, unreviewed Human-vs-AI discrepancies (Phase 18/21): ties the
    // Risk Matrix system into the headline Executive Summary for the first
    // time. Computed inline over the already-fetched openRisks rather than
    // a second getMatrixDiscrepancies() round trip.
    const openDiscrepancyCount = openRisks.filter(r => {
      const d = RiskService.detectMatrixDiscrepancy(r);
      return d !== null && d.hasDiscrepancy && !d.reviewed;
    }).length;

    return {
      overallScore, overallLevel, overallScoreTrendPct,
      criticalCount: openRisks.filter(r => r.level === 'CRITICAL').length,
      highCount: openRisks.filter(r => r.level === 'HIGH').length,
      increasingCount: openRisks.filter(r => r.trend === 'INCREASING').length,
      overdueCount: openRisks.filter(r => r.dueDate && new Date(r.dueDate).getTime() < Date.now()).length,
      openDiscrepancyCount,
      totalOpenRisks: openRisks.length,
    };
  }

  async getTopRisks(companyId: string, projectId: string, limit = 10): Promise<RiskRow[]> {
    const risks = await this.risk.listRisks(companyId, projectId);
    return risks.filter(r => isOpenRiskStatus(r.status)).slice(0, limit);
  }

  /** Emerging risks (section 23): not yet critical, but trending up. */
  async getEmergingRisks(companyId: string, projectId: string, limit = 10): Promise<RiskRow[]> {
    const risks = await this.risk.listRisks(companyId, projectId);
    return risks
      .filter(r => isOpenRiskStatus(r.status) && r.trend === 'INCREASING' && r.level !== 'CRITICAL')
      .slice(0, limit);
  }

  async getRiskByDiscipline(companyId: string, projectId: string) {
    const rows = await this.db.withTenant(companyId, sql => sql<{ discipline: string | null; c: string; avgScore: string }[]>`
      SELECT discipline, COUNT(*) AS c, AVG(score) AS avg_score FROM risks
      WHERE project_id = ${projectId} AND status NOT IN ('RESOLVED','CLOSED')
      GROUP BY discipline`);
    return rows.map(r => ({ discipline: r.discipline ?? 'UNSPECIFIED', count: Number(r.c), averageScore: Math.round(Number(r.avgScore)) }));
  }

  async getRiskByLocation(companyId: string, projectId: string) {
    const rows = await this.db.withTenant(companyId, sql => sql<{ locationLabel: string | null; c: string; avgScore: string }[]>`
      SELECT location_label, COUNT(*) AS c, AVG(score) AS avg_score FROM risks
      WHERE project_id = ${projectId} AND status NOT IN ('RESOLVED','CLOSED') AND location_label IS NOT NULL
      GROUP BY location_label ORDER BY c DESC`);
    return rows.map(r => ({ location: r.locationLabel, count: Number(r.c), averageScore: Math.round(Number(r.avgScore)) }));
  }

  /** Real historical trend from risk_snapshots only; never fabricated (section 25). */
  /**
   * The Project Risk Index per day (computeRiskIndexTrend): the same
   * severity-weighted index the executive summary shows, so the trend ends
   * on today's live value. Before 24 Dec 2026 this was a plain average of
   * every snapshot that day, a different measure that also kept showing the
   * last snapshot after risks were resolved (the Risk page read 0 while its
   * trend ended on 4). Each risk's latest snapshot from before the window is
   * read too, so a risk scored before the window still counts inside it.
   */
  async getProjectRiskTrend(companyId: string, projectId: string, days: 7 | 14 | 30 | 90) {
    const now = new Date();
    const since = new Date(now.getTime() - days * 86400000);
    const [risks, snapshots] = await Promise.all([
      this.risk.listRisks(companyId, projectId),
      this.db.withTenant(companyId, sql => sql<{ riskId: string; score: number; level: RiskLevel; snapshotAt: Date }[]>`
        (SELECT DISTINCT ON (risk_id) risk_id, score, level, snapshot_at FROM risk_snapshots
          WHERE project_id = ${projectId} AND snapshot_at < ${since.toISOString()}
          ORDER BY risk_id, snapshot_at DESC)
        UNION ALL
        (SELECT risk_id, score, level, snapshot_at FROM risk_snapshots
          WHERE project_id = ${projectId} AND snapshot_at >= ${since.toISOString()})`),
    ]);
    return computeRiskIndexTrend(snapshots, risks, since, now);
  }

  /**
   * Risk movement during a period (brief Phase 3): emerged/worsened/
   * improved/unresolved, each a plain bucket over data that already
   * exists; never a new scoring concept. "Emerged" and "resolved/closed"
   * come straight from firstDetectedAt/resolvedAt/closedAt; "worsened" and
   * "improved" compare each open risk's CURRENT score against its real
   * risk_snapshots score as of the window start (the exact same snapshot
   * lookup and the exact same ±5 "material change" threshold
   * recalculateForNode() already uses live), not the live `trend` field;
   * that field reflects the change since this risk's last recalculation
   * (event-driven, could be hours or months ago), which isn't the same
   * question as "what changed during this reporting window". A risk with
   * no snapshot at or before the window start is left out of worsened/
   * improved/unresolved entirely (never guessed) unless it's new enough to
   * already be counted as emerged.
   */
  async getRiskMovement(companyId: string, projectId: string, days: 7 | 14 | 30 = 7) {
    const since = new Date(Date.now() - days * 86400000);
    const risks = await this.risk.listRisks(companyId, projectId);

    // Only risks old enough to have existed before the window are
    // candidates for a prior-snapshot comparison; anything newer is
    // already classified as "emerged" inside classifyRiskMovement().
    const candidates = risks.filter(r => isOpenRiskStatus(r.status) && new Date(r.firstDetectedAt) < since);
    const priorScores = candidates.length > 0
      ? await this.db.withTenant(companyId, sql => sql<{ riskId: string; score: number }[]>`
          SELECT DISTINCT ON (risk_id) risk_id, score FROM risk_snapshots
          WHERE risk_id = ANY(${candidates.map(r => r.id)}) AND snapshot_at <= ${since.toISOString()}
          ORDER BY risk_id, snapshot_at DESC`)
      : [];
    const priorScoreById = new Map(priorScores.map(p => [p.riskId, p.score]));

    return { windowDays: days, ...classifyRiskMovement(risks, since, priorScoreById) };
  }

  /** Cluster detection (section 33): locations with concentrated open risk. */
  async getRiskClusters(companyId: string, projectId: string, minCount = 3) {
    const rows = await this.db.withTenant(companyId, sql => sql<{ locationLabel: string; c: string; avgScore: string }[]>`
      SELECT location_label, COUNT(*) AS c, AVG(score) AS avg_score FROM risks
      WHERE project_id = ${projectId} AND status NOT IN ('RESOLVED','CLOSED') AND location_label IS NOT NULL
      GROUP BY location_label HAVING COUNT(*) >= ${minCount} ORDER BY c DESC`);
    return rows.map(r => ({ location: r.locationLabel, connectedRiskCount: Number(r.c), averageScore: Math.round(Number(r.avgScore)) }));
  }

  // ── Graph visualization support (brief sections 11, 28-29) ──────────────

  /**
   * The whole-project (or filtered) graph for the Risk Graph visualization.
   * Bounded by whatever real data exists for the project; there is no
   * separate depth/node cap here the way getNeighborhood has one, since
   * this reads the already-persisted, already-bounded per-project node set
   * rather than doing a live traversal. Each node is annotated with its
   * associated risk's score/level/status when one exists, so the frontend
   * can filter/color by risk level without a second round trip.
   */
  async getProjectGraph(companyId: string, projectId: string, filters: { nodeTypes?: RiskNodeType[]; discipline?: string } = {}) {
    const nodes = await this.graph.getNodesByProject(companyId, projectId, filters.nodeTypes);
    const filteredNodes = filters.discipline ? nodes.filter(n => n.discipline === filters.discipline) : nodes;
    const nodeIds = filteredNodes.map(n => n.id);
    const edges = await this.graph.getEdgesAmongNodes(companyId, projectId, nodeIds);
    return { nodes: await this.annotateNodesWithRisk(companyId, projectId, filteredNodes), edges };
  }

  /** Same shape as getProjectGraph, but scoped to one risk's bounded neighborhood instead of the whole project (section 11's "expand/focus" view). */
  async getGraphNeighborhood(companyId: string, projectId: string, rootNodeId: string, maxDepth?: number) {
    const { nodes, edges } = await this.graph.getNeighborhood(companyId, rootNodeId, { maxDepth });
    return { nodes: await this.annotateNodesWithRisk(companyId, projectId, nodes), edges };
  }

  private async annotateNodesWithRisk(companyId: string, projectId: string, nodes: GraphNodeRow[]) {
    const nodeIds = nodes.map(n => n.id);
    const riskRows = nodeIds.length > 0
      ? await this.db.withTenant(companyId, sql => sql<{ rootNodeId: string; score: number; level: RiskLevel; status: RiskStatus }[]>`
          SELECT root_node_id, score, level, status FROM risks WHERE project_id = ${projectId} AND root_node_id = ANY(${nodeIds})`)
      : [];
    const riskByNode = new Map(riskRows.map(r => [r.rootNodeId, r]));
    return nodes.map(n => ({ ...n, risk: riskByNode.get(n.id) ?? null }));
  }

  /** Node click detail (section 29): the node itself, its associated risk if any, and its direct neighbors with relationship context. */
  async getNodeDetail(companyId: string, nodeId: string, projectId?: string) {
    const node = await this.graph.getNode(companyId, nodeId);
    if (!node || (projectId !== undefined && node.projectId !== projectId)) throw new NotFoundException('Node not found.');

    const [outgoing, incoming, risk] = await Promise.all([
      this.graph.getOutgoingEdges(companyId, nodeId),
      this.graph.getIncomingEdges(companyId, nodeId),
      this.risk.getRiskByRootNode(companyId, nodeId),
    ]);

    const related = await Promise.all([
      ...outgoing.map(async (e) => ({ node: await this.graph.getNode(companyId, e.toNodeId), relationshipType: e.relationshipType, direction: 'outgoing' as const, source: e.source, confidence: e.confidence })),
      ...incoming.map(async (e) => ({ node: await this.graph.getNode(companyId, e.fromNodeId), relationshipType: e.relationshipType, direction: 'incoming' as const, source: e.source, confidence: e.confidence })),
    ]);

    return { node, risk, related: related.filter(r => r.node !== null) };
  }

  /** Empty-state / data-availability honesty (brief section 44). */
  async getDataAvailability(companyId: string, projectId: string) {
    // Every RISK_WORTHY_NODE_TYPES source table, not a subset: a project
    // can still carry real, undeleted Drawings or Submittals (both
    // risk-worthy, neither counted here before) that legitimately drive
    // Executive Summary's open-risk total while this breakdown reported
    // nothing for them at all -- reported as "shows risks while there is
    // nothing," when the actual gap was that two whole categories were
    // invisible here, not that the risk count itself was wrong.
    const [[rfiCount], [issueCount], [snagCount], [qaCount], [bimCount], [qaqcCount], [drawingCount], [submittalCount]] = await Promise.all([
      this.db.withTenant(companyId, sql => sql<{ c: string }[]>`SELECT COUNT(*) AS c FROM rfis WHERE project_id = ${projectId}`),
      this.db.withTenant(companyId, sql => sql<{ c: string }[]>`SELECT COUNT(*) AS c FROM issues WHERE project_id = ${projectId}`),
      this.db.withTenant(companyId, sql => sql<{ c: string }[]>`SELECT COUNT(*) AS c FROM snag_items WHERE project_id = ${projectId}`),
      this.db.withTenant(companyId, sql => sql<{ c: string }[]>`SELECT COUNT(*) AS c FROM qa_inspections WHERE project_id = ${projectId}`),
      this.db.withTenant(companyId, sql => sql<{ c: string }[]>`SELECT COUNT(*) AS c FROM bim_elements WHERE project_id = ${projectId}`),
      this.db.withTenant(companyId, sql => sql<{ c: string }[]>`SELECT COUNT(*) AS c FROM qaqc_records WHERE project_id = ${projectId} AND record_type = 'ncr'`),
      // The OLDER 'drawings' table (Floor Plans/BuildLens Captures pin
      // tool), which is what the risk engine's 'drawing' node type
      // actually extracts from -- NOT the newer site_drawings register
      // (relationship-extraction.service.ts's extractDrawings()).
      this.db.withTenant(companyId, sql => sql<{ c: string }[]>`SELECT COUNT(*) AS c FROM drawings WHERE project_id = ${projectId}`),
      this.db.withTenant(companyId, sql => sql<{ c: string }[]>`SELECT COUNT(*) AS c FROM submittals WHERE project_id = ${projectId}`),
    ]);
    return {
      rfisAvailable: Number(rfiCount.c),
      issuesAvailable: Number(issueCount.c),
      snagItemsAvailable: Number(snagCount.c),
      qaInspectionsAvailable: Number(qaCount.c),
      qaqcRecordsAvailable: Number(qaqcCount.c),
      drawingsAvailable: Number(drawingCount.c),
      submittalsAvailable: Number(submittalCount.c),
      bimElementRelationships: Number(bimCount.c) > 0 ? 'Available' : 'Not available',
      programmeData: 'Not connected — no programme/schedule module exists in this system yet.',
      procurementData: 'Not connected — no procurement/material module exists in this system yet.',
    };
  }
}
