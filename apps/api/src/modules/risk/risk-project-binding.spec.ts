import { NotFoundException } from '@nestjs/common';
import { RiskService } from './risk.service';
import { RiskAnalyticsService } from './risk-analytics.service';
import { AiToolsService, type AssistantContext } from '../ai/ai-tools.service';
import type { RiskGraphService } from './risk-graph.service';
import type { DatabaseService } from '../../database/database.service';
import type { RelationshipExtractionService } from './relationship-extraction.service';
import type { SignalsService } from './signals.service';
import type { ScoringService } from './scoring.service';

// Project-binding regression tests (F-02 follow-up): an id from another project of the SAME
// company must not be readable through this project's route or through the AI assistant.
// Synthetic ids only.
const COMPANY = 'company-1';
const P_A = 'project-A';
const P_B = 'project-B';

function makeRisk(opts: { riskProjectId?: string; nodeProjectId?: string; rows?: unknown[] } = {}) {
  const graph = {
    getNodeByEntity: jest.fn().mockResolvedValue({ id: 'node-1', projectId: opts.nodeProjectId ?? P_B }),
    getNode: jest.fn().mockResolvedValue({ id: 'node-1', projectId: opts.nodeProjectId ?? P_B }),
  };
  const sqlTag = jest.fn().mockResolvedValue(opts.rows ?? []);
  const db = { withTenant: jest.fn((_c: string, fn: (s: unknown) => unknown) => fn(sqlTag)) };
  const svc = new RiskService(db as unknown as DatabaseService, graph as unknown as RiskGraphService,
    {} as RelationshipExtractionService, {} as SignalsService, {} as ScoringService);
  // getRiskByRootNode reads through db; stub at the instance for a precise unit test
  jest.spyOn(svc, 'getRiskByRootNode').mockResolvedValue({ id: 'risk-1', projectId: opts.riskProjectId ?? P_B, level: 'HIGH' } as never);
  const analytics = new RiskAnalyticsService(db as unknown as DatabaseService, graph as unknown as RiskGraphService, {} as ScoringService, svc);
  return { svc, analytics, graph, sqlTag };
}

describe('RiskService project binding', () => {
  it('getRiskByEntity returns the risk when it belongs to the URL project', async () => {
    const { svc } = makeRisk({ riskProjectId: P_A });
    await expect(svc.getRiskByEntity(COMPANY, 'issue', 'issue-1', P_A)).resolves.toMatchObject({ id: 'risk-1' });
  });

  it("getRiskByEntity hides another project's risk (same answer as 'not found')", async () => {
    const { svc } = makeRisk({ riskProjectId: P_B });
    await expect(svc.getRiskByEntity(COMPANY, 'issue', 'issue-from-B', P_A)).resolves.toBeNull();
  });

  it('assertRiskInProject passes for the owning project and 404s for another', async () => {
    const ok = makeRisk({ rows: [{ id: 'risk-1' }] });
    await expect(ok.svc.assertRiskInProject(COMPANY, P_A, 'risk-1')).resolves.toBeUndefined();
    const bad = makeRisk({ rows: [] });
    await expect(bad.svc.assertRiskInProject(COMPANY, P_A, 'risk-of-B')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('assertRiskInProject filters on BOTH risk id and project id in the query', async () => {
    const { svc, sqlTag } = makeRisk({ rows: [{ id: 'risk-1' }] });
    await svc.assertRiskInProject(COMPANY, P_A, 'risk-1');
    const values = sqlTag.mock.calls[0].slice(1);
    expect(values).toEqual(expect.arrayContaining(['risk-1', P_A]));
  });

  it("getNodeDetail 404s for another project's graph node", async () => {
    const { analytics } = makeRisk({ nodeProjectId: P_B });
    await expect(analytics.getNodeDetail(COMPANY, 'node-1', P_A)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AI assistant tool: getRiskForCurrentResource', () => {
  function makeTools(riskResult: unknown) {
    const risk = { getRiskByEntity: jest.fn().mockResolvedValue(riskResult) };
    const tools = new AiToolsService({} as never, {} as never, {} as never, risk as never, {} as never, {} as never, {} as never,
      {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);
    return { tools, risk };
  }
  const ctx: AssistantContext = { companyId: COMPANY, projectId: P_A, userId: 'u1', currentResourceType: 'issue', currentResourceId: 'issue-from-B' };

  it('passes the assistant\'s authorised project id to the lookup, so another project\'s entity cannot be resolved', async () => {
    const { tools, risk } = makeTools(null);
    await expect(tools.getRiskForCurrentResource(ctx)).resolves.toBeNull();
    expect(risk.getRiskByEntity).toHaveBeenCalledWith(COMPANY, 'issue', 'issue-from-B', P_A);
  });
});
