import { AiToolsService, type AssistantContext } from './ai-tools.service';
import type { RfisService } from '../rfis/rfis.service';
import type { IssuesService } from '../issues/issues.service';
import type { SnaggingService } from '../snagging/snagging.service';
import type { RiskService } from '../risk/risk.service';
import type { ProgressReportsService } from '../progress-reports/progress-reports.service';
import type { DocumentsService } from '../documents/documents.service';
import type { ProjectsService } from '../projects/projects.service';
import type { DrawingsService } from '../drawings/drawings.service';
import type { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import type { QaqcService } from '../qaqc/qaqc.service';
import type { SubmittalsService } from '../submittals/submittals.service';
import type { TransmittalsService } from '../transmittals/transmittals.service';
import type { QaInspectionsService } from '../qa-inspections/qa-inspections.service';

const ctx: AssistantContext = { companyId: 'company-1', projectId: 'project-1', userId: 'user-1' };

function makeTools() {
  const rfis = { findAll: jest.fn().mockResolvedValue({ data: [] }), findOne: jest.fn().mockResolvedValue({}) };
  const issues = { findAll: jest.fn().mockResolvedValue({ data: [] }), findOne: jest.fn().mockResolvedValue({}) };
  const snagging = {};
  const risk = {};
  const progressReports = {};
  const documents = {};
  const projects = {};
  const drawings = { getRevisionActivity: jest.fn().mockResolvedValue([]) };
  const aiClient = {};
  const qaqc = { findAll: jest.fn().mockResolvedValue({ data: [] }) };
  const submittals = { findAll: jest.fn().mockResolvedValue({ data: [] }) };
  const transmittals = { findAll: jest.fn().mockResolvedValue({ data: [] }) };
  const qa = { findAll: jest.fn().mockResolvedValue({ data: [] }) };
  const siteDrawings = { listDrawings: jest.fn().mockResolvedValue({ total: 0, data: [] }), getHubCounts: jest.fn() };

  const tools = new AiToolsService(
    rfis as unknown as RfisService,
    issues as unknown as IssuesService,
    snagging as unknown as SnaggingService,
    risk as unknown as RiskService,
    progressReports as unknown as ProgressReportsService,
    documents as unknown as DocumentsService,
    projects as unknown as ProjectsService,
    drawings as unknown as DrawingsService,
    aiClient as unknown as AiClientService,
    qaqc as unknown as QaqcService,
    submittals as unknown as SubmittalsService,
    transmittals as unknown as TransmittalsService,
    qa as unknown as QaInspectionsService,
    siteDrawings as never,
    {} as never,
    {} as never,
  );

  return { tools, rfis, issues, qaqc, submittals, transmittals, qa, drawings, siteDrawings };
}

describe('AiToolsService.getDrawingChanges', () => {
  it('reads revision history scoped to the session company and route project, and counts from it', async () => {
    const { tools, drawings } = makeTools();
    drawings.getRevisionActivity.mockResolvedValue([
      { id: 'd1', drawingNumber: 'A-101', title: 'Plan', revision: 'A', createdAt: '2026-01-01T00:00:00Z', levelName: 'Ground' },
      { id: 'd2', drawingNumber: 'A-101', title: 'Plan', revision: 'B', createdAt: '2026-01-05T00:00:00Z', levelName: 'Ground' },
    ]);
    const result = await tools.getDrawingChanges(ctx);
    expect(drawings.getRevisionActivity).toHaveBeenCalledWith('company-1', 'project-1');
    expect(result).toMatchObject({ tool: 'getDrawingChanges', category: 'drawing' });
    const data = result.data as { totalDrawings: number; windows: { allTime: { drawingsRevised: number; revisionUploads: number } } };
    expect(data.totalDrawings).toBe(1);
    expect(data.windows.allTime).toMatchObject({ drawingsRevised: 1, revisionUploads: 1 });
  });

  it('returns zeros, not an error, for a project with no drawings', async () => {
    const { tools } = makeTools();
    const data = (await tools.getDrawingChanges(ctx)).data as { totalDrawings: number; windows: { allTime: unknown } };
    expect(data.totalDrawings).toBe(0);
    expect(data.windows.allTime).toEqual({ drawingsRevised: 0, revisionUploads: 0, newDrawings: 0 });
  });
});

// CRITICAL regression: these three tools previously called their underlying
// service methods WITHOUT the asking user's id, which silently disables
// RfisService/IssuesService's own subcontractor-isolation check
// (isProjectSubcontractor returns false when viewerId is falsy): a
// subcontractor asking the AI assistant could see every other
// subcontractor's RFIs/issues, the exact leak that check exists to prevent
// on the regular REST routes.
describe('AiToolsService — subcontractor isolation is actually passed through', () => {
  it('getOpenRfis passes ctx.userId as the viewer to RfisService.findAll', async () => {
    const { tools, rfis } = makeTools();
    await tools.getOpenRfis(ctx);
    expect(rfis.findAll).toHaveBeenCalledWith('company-1', 'project-1', expect.any(Object), 'user-1');
  });

  it('getRfiDetails passes ctx.userId as the viewer to RfisService.findOne', async () => {
    const { tools, rfis } = makeTools();
    await tools.getRfiDetails(ctx, 'rfi-1');
    expect(rfis.findOne).toHaveBeenCalledWith('company-1', 'project-1', 'rfi-1', 'user-1');
  });

  it('getIssueDetails passes ctx.userId as the viewer to IssuesService.findOne', async () => {
    const { tools, issues } = makeTools();
    await tools.getIssueDetails(ctx, 'issue-1');
    expect(issues.findOne).toHaveBeenCalledWith('company-1', 'project-1', 'issue-1', 'user-1');
  });

  it('getOpenIssues passes ctx.userId as the viewer to IssuesService.findAll', async () => {
    const { tools, issues } = makeTools();
    await tools.getOpenIssues(ctx);
    expect(issues.findAll).toHaveBeenCalledWith('company-1', 'project-1', expect.any(Object), 'user-1');
  });

  it('getOpenSubmittals passes ctx.userId as the viewer to SubmittalsService.findAll', async () => {
    const { tools, submittals } = makeTools();
    await tools.getOpenSubmittals(ctx);
    expect(submittals.findAll).toHaveBeenCalledWith('company-1', 'project-1', expect.any(Object), 'user-1');
  });
});

describe('AiToolsService — new QAQC/Transmittals/QA Inspections tools', () => {
  it('getOpenSors/getOpenWirs/getOpenMirs each query qaqc_records with the right recordType', async () => {
    const { tools, qaqc } = makeTools();
    await tools.getOpenSors(ctx);
    await tools.getOpenWirs(ctx);
    await tools.getOpenMirs(ctx);
    expect(qaqc.findAll).toHaveBeenNthCalledWith(1, 'company-1', 'project-1', expect.objectContaining({ recordType: 'sor' }));
    expect(qaqc.findAll).toHaveBeenNthCalledWith(2, 'company-1', 'project-1', expect.objectContaining({ recordType: 'wir' }));
    expect(qaqc.findAll).toHaveBeenNthCalledWith(3, 'company-1', 'project-1', expect.objectContaining({ recordType: 'mir' }));
  });

  it('getRecentTransmittals does not require (and does not pass) a viewer id -- transmittals have no subcontractor isolation', async () => {
    const { tools, transmittals } = makeTools();
    await tools.getRecentTransmittals(ctx);
    expect(transmittals.findAll).toHaveBeenCalledWith('company-1', 'project-1', expect.any(Object));
  });

  it('getOpenInspections filters to scheduled/in_progress inspections only', async () => {
    const { tools, qa } = makeTools();
    qa.findAll.mockResolvedValue({
      data: [
        { inspectionNumber: 'QAQC-0001', status: 'scheduled' },
        { inspectionNumber: 'QAQC-0002', status: 'passed' },
        { inspectionNumber: 'QAQC-0003', status: 'in_progress' },
      ],
    });
    const result = await tools.getOpenInspections(ctx);
    expect((result.data as Array<{ inspectionNumber: string }>).map((r) => r.inspectionNumber)).toEqual(['QAQC-0001', 'QAQC-0003']);
  });

  it('getSiteDrawings reports the register total and a per-status count, not just the floor-plan listing', async () => {
    const { tools, siteDrawings } = makeTools();
    siteDrawings.listDrawings.mockResolvedValue({
      total: 4,
      data: [
        { drawingNumber: 'A-101', drawingTitle: 'Plan', currentWorkflowStatus: 'under_review', currentRevision: { revisionNumber: 'B' } },
        { drawingNumber: 'A-102', drawingTitle: 'Plan 2', currentWorkflowStatus: 'under_review', currentRevision: { revisionNumber: 'A' } },
        { drawingNumber: 'S-201', drawingTitle: 'Slab', currentWorkflowStatus: 'approved', currentRevision: null },
        { drawingNumber: 'S-202', drawingTitle: 'Wall', currentWorkflowStatus: 'approved', currentRevision: null },
      ],
    });
    const result = await tools.getSiteDrawings({ companyId: 'c1', projectId: 'p1', userId: 'u1' } as never);
    expect(siteDrawings.listDrawings).toHaveBeenCalledWith('c1', 'p1', { page: 1, perPage: 200 });
    expect((result.data as { totalDrawings: number }).totalDrawings).toBe(4);
    expect((result.data as { countsByConsultantStatus: Record<string, number> }).countsByConsultantStatus).toEqual({ under_review: 2, approved: 2 });
  });

  it('getSiteDrawings says which drawings M4 Engineering released, not only what the consultant approved', async () => {
    const { tools, siteDrawings } = makeTools();
    const drawing = (drawingNumber: string, m4ReleaseStatus: string | null) => ({
      drawingNumber, currentWorkflowStatus: 'APPROVED', currentRevision: { revisionNumber: '01', workflowStatus: 'APPROVED', isSuperseded: false, m4ReleaseStatus },
    });
    siteDrawings.listDrawings.mockResolvedValue({ total: 3, data: [drawing('S-101', 'PENDING_REVIEW'), drawing('S-102', 'RELEASED'), drawing('S-103', null)] });
    const { data } = await tools.getSiteDrawings({ companyId: 'c1', projectId: 'p1', userId: 'u1' } as never);
    expect(data).toMatchObject({
      releasedForConstruction: { total: 1, drawings: [{ drawingNumber: 'S-102' }] },
      notReleasedForConstruction: { total: 2, drawings: [{ drawingNumber: 'S-101' }, { drawingNumber: 'S-103' }] },
    });
  });

  it('getSiteDrawings reads the whole register, and warns when a list is still cut short', async () => {
    const { tools, siteDrawings } = makeTools();
    // 260 drawings, only the last 5 released: past both the old 50 and one page of 200.
    const register = Array.from({ length: 260 }, (_, i) => ({
      drawingNumber: `S-${i + 1}`, currentWorkflowStatus: 'APPROVED',
      currentRevision: { revisionNumber: '01', workflowStatus: 'APPROVED', isSuperseded: false, m4ReleaseStatus: i >= 255 ? 'RELEASED' : 'PENDING_REVIEW' },
    }));
    siteDrawings.listDrawings.mockImplementation(async (_c: string, _p: string, f: { page: number; perPage: number }) => ({
      total: register.length, data: register.slice((f.page - 1) * f.perPage, f.page * f.perPage),
    }));
    const data = (await tools.getSiteDrawings({ companyId: 'c1', projectId: 'p1', userId: 'u1' } as never)).data as {
      totalDrawings: number; countsByConsultantStatus: Record<string, number>;
      releasedForConstruction: { drawings: { drawingNumber: string }[]; warning?: string }; notReleasedForConstruction: { total: number; drawings: unknown[]; warning?: string };
    };
    expect(data.totalDrawings).toBe(260);
    expect(data.countsByConsultantStatus).toEqual({ APPROVED: 260 });
    expect(data.releasedForConstruction.drawings.map((d) => d.drawingNumber)).toEqual(['S-256', 'S-257', 'S-258', 'S-259', 'S-260']);
    expect(data.releasedForConstruction.warning).toBeUndefined();
    expect(data.notReleasedForConstruction.drawings).toHaveLength(50);
    expect(data.notReleasedForConstruction.warning).toContain('first 50 of 255');
  });

  // Projects Documents Hub, Phase 4: the other categories, each counted on its own and never mixed with drawings.
  it('getProjectDocumentsHub reports each category separately and lists only that category', async () => {
    const { tools, siteDrawings } = makeTools();
    const empty = { total: 0, disciplines: {} };
    siteDrawings.getHubCounts.mockResolvedValue({ categories: {
      SITE_DRAWING: { total: 40, disciplines: { CIVIL: 40 } }, MAIN_CONTRACTOR_MATERIAL: empty, SUBCONTRACTOR_MATERIAL: empty,
      MAIN_CONTRACTOR_CALCULATION: empty, SUBCONTRACTOR_CALCULATION: empty, METHOD_STATEMENT: { total: 2, disciplines: { CIVIL: 1, MEP: 1 } },
    } });
    siteDrawings.listDrawings.mockResolvedValue({ total: 2, data: [
      { drawingNumber: 'MS-01', drawingTitle: 'Excavation', discipline: 'Civil', contractorName: 'M4 MEP', submissionType: 'subcontractor', currentWorkflowStatus: 'APPROVED', currentRevision: { revisionNumber: 'A' } },
      { drawingNumber: 'MS-02', drawingTitle: 'Chilled water', discipline: 'MEP', contractorName: 'Al Bahar MC', submissionType: 'main_contractor', currentWorkflowStatus: 'UNDER_REVIEW', currentRevision: { revisionNumber: 'B' } },
    ] });
    const result = await tools.getProjectDocumentsHub({ companyId: 'c1', projectId: 'p1', userId: 'u1' } as never);
    // Only the category that has documents is listed, and only with its own filter.
    expect(siteDrawings.listDrawings).toHaveBeenCalledTimes(1);
    expect(siteDrawings.listDrawings).toHaveBeenCalledWith('c1', 'p1', { documentCategory: 'METHOD_STATEMENT', page: 1, perPage: 25 });
    const data = result.data as { siteDrawingsTotal: number; categories: { category: string; total: number; countsByDiscipline: Record<string, number>; documents: { contractor: string; submittedBy: string }[] }[] };
    expect(data.siteDrawingsTotal).toBe(40);
    expect(data.categories.map((c) => c.category)).toEqual([
      'Main Contractor Materials', 'Subcontractor Materials', 'Main Contractor Calculations', 'Subcontractor Calculations', 'Method Statements',
    ]);
    const ms = data.categories[4];
    expect(ms.total).toBe(2);
    expect(ms.countsByDiscipline).toEqual({ Civil: 1, MEP: 1 });
    expect(ms.documents[0]).toMatchObject({ contractor: 'M4 MEP', submittedBy: 'Subcontractor' });
    expect(data.categories[0].total).toBe(0);
  });

  it('getOpenSubmittals filters to submitted/under_review submittals only', async () => {
    const { tools, submittals } = makeTools();
    submittals.findAll.mockResolvedValue({
      data: [
        { submittalNumber: 'SUB-0001', status: 'submitted' },
        { submittalNumber: 'SUB-0002', status: 'approved' },
        { submittalNumber: 'SUB-0003', status: 'under_review' },
      ],
    });
    const result = await tools.getOpenSubmittals(ctx);
    expect((result.data as Array<{ submittalNumber: string }>).map((r) => r.submittalNumber)).toEqual(['SUB-0001', 'SUB-0003']);
  });
});
