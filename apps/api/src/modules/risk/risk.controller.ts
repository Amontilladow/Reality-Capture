import { BadRequestException, Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Delete, Res, StreamableFile } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { AuthenticatedUser, RiskNodeType } from '@engineeringos/types';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireProjectPermission } from '../../common/decorators/require-project-permission.decorator';
import { RiskService, RISK_WORTHY_NODE_TYPES } from './risk.service';
import { OverrideRiskDto } from './dto/override-risk.dto';
import { SetRiskStatusDto } from './dto/set-risk-status.dto';
import { AssignRiskOwnerDto } from './dto/assign-risk-owner.dto';
import { SetRiskDueDateDto } from './dto/set-risk-due-date.dto';
import { GenerateRiskPdfDto } from './dto/generate-risk-pdf.dto';
import { SetHumanAssessmentDto } from './dto/set-human-assessment.dto';
import { SetMatrixOverrideDto } from './dto/set-matrix-override.dto';
import { BulkDeleteDto } from '../../common/dto/bulk-delete.dto';

// Phase 6 security fix: every mutating route in this controller previously
// had no @Roles/@RequireProjectPermission, and RiskService scoped only by
// companyId; confirmed by the Phase 6 audit (grepped for companyRole/
// ForbiddenException/project_members/hasProjectPermission across
// risk.service.ts: zero hits). Any authenticated company user could
// recalculate, override scores, set risk status/owner, or clear matrix
// overrides for any project in the company, not just ones they are
// permitted to edit. Gated to 'manage_project_records'; the same
// permission that already governs editing structural project data
// elsewhere. Reads remain ungated, consistent with this platform's
// company-wide read-visibility model.
@ApiTags('risk')
@ApiBearerAuth()
@Controller('projects/:projectId/risk')
export class RiskController {
  constructor(
    private readonly risk: RiskService,
  ) {}

  @Post('recalculate')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Rebuild the Project Risk Graph and recalculate every risk for this project ("Refresh analysis")' })
  async recalculate(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    await this.risk.recalculateProject(u.companyId, pid);
    return { data: { recalculated: true }, error: null };
  }

  @Get('summary')
  @ApiOperation({ summary: 'Executive Risk Summary — overall score/level/trend and headline counts' })
  async getSummary(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return { data: await this.risk.getExecutiveSummary(u.companyId, pid), error: null };
  }

  @Get('top')
  @ApiOperation({ summary: 'Top management risks, ranked by current score' })
  async getTop(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('limit') limit?: string) {
    return { data: await this.risk.getTopRisks(u.companyId, pid, limit ? Number(limit) : undefined), error: null };
  }

  @Get('emerging')
  @ApiOperation({ summary: 'Emerging risks — not yet critical, but trending up' })
  async getEmerging(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('limit') limit?: string) {
    return { data: await this.risk.getEmergingRisks(u.companyId, pid, limit ? Number(limit) : undefined), error: null };
  }

  @Get('by-discipline')
  async getByDiscipline(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return { data: await this.risk.getRiskByDiscipline(u.companyId, pid), error: null };
  }

  @Get('by-location')
  async getByLocation(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return { data: await this.risk.getRiskByLocation(u.companyId, pid), error: null };
  }

  @Get('clusters')
  @ApiOperation({ summary: 'Locations with a concentration of connected open risk' })
  async getClusters(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return { data: await this.risk.getRiskClusters(u.companyId, pid), error: null };
  }

  @Get('trend')
  @ApiOperation({ summary: 'Real historical risk trend from stored snapshots — 7/14/30/90 days' })
  async getTrend(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('days') days?: string) {
    const parsed = Number(days) as 7 | 14 | 30 | 90;
    const validDays: (7 | 14 | 30 | 90)[] = [7, 14, 30, 90];
    return { data: await this.risk.getProjectRiskTrend(u.companyId, pid, validDays.includes(parsed) ? parsed : 30), error: null };
  }

  @Get('movement')
  @ApiOperation({ summary: 'Risk movement during a period — emerged/worsened/improved/resolved/unresolved, from real snapshot history' })
  async getMovement(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('days') days?: string) {
    const parsed = Number(days) as 7 | 14 | 30;
    const validDays: (7 | 14 | 30)[] = [7, 14, 30];
    return { data: await this.risk.getRiskMovement(u.companyId, pid, validDays.includes(parsed) ? parsed : 7), error: null };
  }

  @Get('data-availability')
  @ApiOperation({ summary: 'Honest data-availability breakdown for empty/partial states' })
  async getDataAvailability(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return { data: await this.risk.getDataAvailability(u.companyId, pid), error: null };
  }

  @Get('briefing')
  // Paid LLM call: own tighter bucket on top of the per-role AiUsageService
  // quota the service applies (same pattern as the assistant's ai.controller.ts).
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'AI-generated project risk briefing, grounded in the executive summary/top risks/clusters -- never a raw model call' })
  async getAiBriefing(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return { data: await this.risk.generateAiBriefing(u.companyId, pid, u), error: null };
  }

  // Binary-response endpoint: same StreamableFile + passthrough Response
  // pattern as reports.controller.ts's own :projectId/reports/pdf route.
  // POST (not GET) because aiBriefing can run to a few paragraphs; too
  // long to carry safely in a query string, same reasoning apiDownloadPost()
  // documents on the frontend.
  @Post('pdf')
  @HttpCode(200)
  @ApiOperation({ summary: 'Download this project\'s Risk Intelligence Report as a formatted PDF' })
  async downloadPdf(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Body() dto: GenerateRiskPdfDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { buffer, filename } = await this.risk.generatePdf(u.companyId, pid, dto.aiBriefing);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
    return new StreamableFile(buffer);
  }

  @Get('graph')
  @ApiOperation({ summary: 'Project Risk Graph for visualization -- the whole project graph (optionally filtered), or one risk\'s bounded neighborhood' })
  async getGraph(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Query('rootNodeId') rootNodeId?: string,
    @Query('maxDepth') maxDepth?: string,
    @Query('nodeTypes') nodeTypes?: string,
    @Query('discipline') discipline?: string,
  ) {
    if (rootNodeId) {
      const result = await this.risk.getGraphNeighborhood(u.companyId, pid, rootNodeId, maxDepth ? Number(maxDepth) : undefined);
      return { data: result, error: null };
    }
    const result = await this.risk.getProjectGraph(u.companyId, pid, {
      nodeTypes: nodeTypes ? (nodeTypes.split(',') as RiskNodeType[]) : undefined,
      discipline,
    });
    return { data: result, error: null };
  }

  @Get('graph/nodes/:nodeId')
  @ApiOperation({ summary: 'Node detail for the graph visualization: the node, its associated risk if any, and its direct neighbors' })
  async getGraphNodeDetail(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('nodeId') nodeId: string) {
    return { data: await this.risk.getNodeDetail(u.companyId, nodeId, pid), error: null };
  }

  @Get()
  @ApiOperation({ summary: 'Full filterable Risk Register' })
  async list(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return { data: await this.risk.listRisks(u.companyId, pid), error: null };
  }

  @Get('discrepancies')
  @ApiOperation({ summary: 'Open risks where the human Risk Matrix assessment and the AI Score disagree on level' })
  async getDiscrepancies(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return { data: await this.risk.getMatrixDiscrepancies(u.companyId, pid), error: null };
  }

  @Get('heatmap')
  @ApiOperation({ summary: 'The 5x5 Risk Matrix heatmap -- open-risk counts per Probability x Impact cell' })
  async getHeatmap(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string) {
    return { data: await this.risk.getRiskHeatmap(u.companyId, pid), error: null };
  }

  private parseNodeType(nodeType: string): typeof RISK_WORTHY_NODE_TYPES[number] {
    if (!RISK_WORTHY_NODE_TYPES.includes(nodeType as typeof RISK_WORTHY_NODE_TYPES[number])) {
      throw new BadRequestException(`nodeType must be one of: ${RISK_WORTHY_NODE_TYPES.join(', ')}.`);
    }
    return nodeType as typeof RISK_WORTHY_NODE_TYPES[number];
  }

  @Get('by-entity')
  @ApiOperation({ summary: 'The Risk (if any) for a given issue/RFI/snag/etc -- for the inline Human Risk Assessment widget on those forms. Read-only: never creates a Risk.' })
  async getByEntity(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Query('nodeType') nodeType: string, @Query('entityId') entityId: string) {
    return { data: await this.risk.getRiskByEntity(u.companyId, this.parseNodeType(nodeType), entityId, pid), error: null };
  }

  @Patch('by-entity/human-assessment')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Record a Human Risk Assessment for an issue/RFI/snag directly, bootstrapping a Risk row if the automated engine has not flagged it yet' })
  async setHumanAssessmentByEntity(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Query('nodeType') nodeType: string,
    @Query('entityId') entityId: string,
    @Body() dto: SetHumanAssessmentDto,
  ) {
    return { data: await this.risk.setHumanAssessmentByEntity(u.companyId, pid, this.parseNodeType(nodeType), entityId, u.id, dto), error: null };
  }

  @Get(':riskId')
  async getOne(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string) {
    await this.risk.assertRiskInProject(u.companyId, pid, riskId);
    return { data: await this.risk.getRiskWithDiscrepancy(u.companyId, riskId), error: null };
  }

  @Delete(':riskId')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete a risk and its entire graph/evidence trail' })
  async deleteRisk(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string) {
    await this.risk.delete(u.companyId, pid, riskId);
    return { data: { message: 'Risk deleted.' }, error: null };
  }

  @Post('bulk-delete')
  @RequireProjectPermission('manage_project_records')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete multiple risks (and their graph/evidence trails) at once' })
  async bulkDeleteRisks(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Body() dto: BulkDeleteDto) {
    return { data: await this.risk.bulkDelete(u.companyId, pid, dto.ids), error: null };
  }

  @Get(':riskId/chain')
  @ApiOperation({ summary: 'Linear, explainable Risk Chain for this risk' })
  async getChain(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string) {
    await this.risk.assertRiskInProject(u.companyId, pid, riskId);
    return { data: await this.risk.getRiskChain(u.companyId, riskId), error: null };
  }

  @Get(':riskId/evidence')
  @ApiOperation({ summary: 'Clickable evidence — every graph node backing this risk, resolved to display data' })
  async getEvidence(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string) {
    await this.risk.assertRiskInProject(u.companyId, pid, riskId);
    return { data: await this.risk.getEvidenceWithNodes(u.companyId, riskId), error: null };
  }

  @Get(':riskId/history')
  @ApiOperation({ summary: 'Historical score snapshots for this risk' })
  async getHistory(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string) {
    await this.risk.assertRiskInProject(u.companyId, pid, riskId);
    return { data: await this.risk.getRiskHistory(u.companyId, riskId), error: null };
  }

  @Patch(':riskId/human-assessment')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Record an engineer\'s manual Probability x Impact Risk Matrix assessment for this risk' })
  async setHumanAssessment(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('riskId') riskId: string,
    @Body() dto: SetHumanAssessmentDto,
  ) {
    return { data: await this.risk.setHumanAssessment(u.companyId, pid, riskId, u.id, dto), error: null };
  }

  @Patch(':riskId/matrix-override')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Resolve a Human-vs-AI Risk Matrix discrepancy: Accept AI Assessment, Keep Human Assessment, or a custom engineer override -- always audited' })
  async setMatrixOverride(
    @CurrentUser() u: AuthenticatedUser,
    @Param('projectId') pid: string,
    @Param('riskId') riskId: string,
    @Body() dto: SetMatrixOverrideDto,
  ) {
    return { data: await this.risk.setMatrixOverride(u.companyId, pid, riskId, u.id, dto), error: null };
  }

  @Delete(':riskId/matrix-override')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Clear a Risk Matrix override, reverting to the default priority (human assessment, else AI score)' })
  async clearMatrixOverride(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string) {
    return { data: await this.risk.clearMatrixOverride(u.companyId, pid, riskId, u.id), error: null };
  }

  @Get(':riskId/assessment-history')
  @ApiOperation({ summary: 'Audit trail of human/AI/override Risk Matrix assessments for this risk' })
  async getAssessmentHistory(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string) {
    await this.risk.assertRiskInProject(u.companyId, pid, riskId);
    return { data: await this.risk.getRiskAssessmentHistory(u.companyId, riskId), error: null };
  }

  @Get(':riskId/ai-explanation')
  // Paid LLM call: own tighter bucket on top of the per-role AiUsageService
  // quota the service applies (same pattern as the assistant's ai.controller.ts).
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'AI-generated explanation of this risk, grounded in its own factors/evidence/chain -- never a different recommendation than the deterministic one' })
  async getAiExplanation(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string) {
    return { data: await this.risk.generateAiExplanation(u.companyId, pid, riskId, u), error: null };
  }

  @Patch(':riskId/override')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'User override — never silently replaces the automated score, both are preserved' })
  async override(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string, @Body() dto: OverrideRiskDto) {
    await this.risk.assertRiskInProject(u.companyId, pid, riskId);
    return { data: await this.risk.overrideRisk(u.companyId, riskId, u.id, dto), error: null };
  }

  @Delete(':riskId/override')
  @RequireProjectPermission('manage_project_records')
  @ApiOperation({ summary: 'Clear a user override, reverting to the automated score' })
  async clearOverride(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string) {
    await this.risk.assertRiskInProject(u.companyId, pid, riskId);
    return { data: await this.risk.clearOverride(u.companyId, riskId), error: null };
  }

  @Patch(':riskId/status')
  @RequireProjectPermission('manage_project_records')
  async setStatus(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string, @Body() dto: SetRiskStatusDto) {
    return { data: await this.risk.setStatus(u.companyId, pid, riskId, u.id, dto.status, dto.reason), error: null };
  }

  @Patch(':riskId/owner')
  @RequireProjectPermission('manage_project_records')
  async assignOwner(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string, @Body() dto: AssignRiskOwnerDto) {
    await this.risk.assertRiskInProject(u.companyId, pid, riskId);
    return { data: await this.risk.assignOwner(u.companyId, riskId, dto.ownerId ?? null), error: null };
  }

  @Patch(':riskId/due-date')
  @RequireProjectPermission('manage_project_records')
  async setDueDate(@CurrentUser() u: AuthenticatedUser, @Param('projectId') pid: string, @Param('riskId') riskId: string, @Body() dto: SetRiskDueDateDto) {
    await this.risk.assertRiskInProject(u.companyId, pid, riskId);
    return { data: await this.risk.setDueDate(u.companyId, riskId, dto.dueDate ?? null), error: null };
  }
}
