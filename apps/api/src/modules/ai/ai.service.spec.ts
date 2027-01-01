import { ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '@engineeringos/types';
import { AiService, AssistantQuotaExceededError } from './ai.service';
import { DomainGuardService } from './domain-guard.service';
import type { AiUsageService } from '../ai-platform/usage/ai-usage.service';
import type { AiToolsService } from './ai-tools.service';
import type { ProviderFactory } from '../ai-platform/providers/provider.factory';
import type { AiConnectionsService } from '../ai-connections/ai-connections.service';
import type { SiteRoleService } from '../../common/authorization/site-role.service';

const user: AuthenticatedUser = {
  id: 'user-1', email: 'u@example.com', companyId: 'company-1', companyRole: 'consultant',
  firstName: 'Pat', lastName: 'Consultant', pendingApproval: false,
};

function makeService(opts: {
  usageAllowed?: boolean;
  usageReason?: 'daily_limit' | 'rate_limit';
  siteRoleRestricted?: boolean;
  cloudflare?: unknown;
  assistantProvider?: string;
  neurons?: unknown;
} = {}) {
  const domainGuard = new DomainGuardService();

  const usage = {
    checkAndReserve: jest.fn().mockResolvedValue(
      opts.usageAllowed === false
        ? { allowed: false, reason: opts.usageReason ?? 'daily_limit', dailyUsed: 30, dailyLimit: 30 }
        : { allowed: true, dailyUsed: 1, dailyLimit: 30 },
    ),
    getRemaining: jest.fn().mockResolvedValue({ dailyUsed: 1, dailyLimit: 30 }),
    release: jest.fn().mockResolvedValue(undefined),
    log: jest.fn(),
    reserveNeurons: jest.fn().mockResolvedValue(opts.neurons ?? { key: 'k' }),
    settleNeurons: jest.fn().mockResolvedValue(undefined),
    markNeuronsExhausted: jest.fn().mockResolvedValue(undefined),
  };

  const tools = {
    getProjectSummary: jest.fn().mockResolvedValue({ tool: 'getProjectSummary', category: 'project', data: { name: 'Test Project' } }),
    getOpenRfis: jest.fn().mockResolvedValue({ tool: 'getOpenRfis', category: 'rfi', data: [] }),
    getOpenNcrs: jest.fn().mockResolvedValue({ tool: 'getOpenNcrs', category: 'qaqc', data: [] }),
    getOpenSors: jest.fn().mockResolvedValue({ tool: 'getOpenSors', category: 'qaqc', data: [] }),
    getOpenWirs: jest.fn().mockResolvedValue({ tool: 'getOpenWirs', category: 'qaqc', data: [] }),
    getOpenMirs: jest.fn().mockResolvedValue({ tool: 'getOpenMirs', category: 'qaqc', data: [] }),
    getOpenIssues: jest.fn().mockResolvedValue({ tool: 'getOpenIssues', category: 'issue', data: [] }),
    getIssueDetails: jest.fn().mockResolvedValue({ tool: 'getIssueDetails', category: 'issue', data: {} }),
    getOpenSubmittals: jest.fn().mockResolvedValue({ tool: 'getOpenSubmittals', category: 'submittal', data: [] }),
    getRecentTransmittals: jest.fn().mockResolvedValue({ tool: 'getRecentTransmittals', category: 'transmittal', data: [] }),
    getOpenInspections: jest.fn().mockResolvedValue({ tool: 'getOpenInspections', category: 'inspection', data: [] }),
    getHighRiskIssues: jest.fn().mockResolvedValue({ tool: 'getHighRiskIssues', category: 'risk', data: [] }),
    getRiskSummary: jest.fn().mockResolvedValue({ tool: 'getRiskSummary', category: 'risk', data: {} }),
    getFloorPlanDetails: jest.fn().mockResolvedValue({ tool: 'getFloorPlanDetails', category: 'drawing', data: [] }),
    getDrawingChanges: jest.fn().mockResolvedValue({ tool: 'getDrawingChanges', category: 'drawing', data: {} }),
    getSiteDrawings: jest.fn().mockResolvedValue({ tool: 'getSiteDrawings', category: 'drawing', data: {} }),
    getProjectDocumentsHub: jest.fn().mockResolvedValue({ tool: 'getProjectDocumentsHub', category: 'drawing', data: {} }),
    searchProjectDocuments: jest.fn().mockResolvedValue({ tool: 'searchProjectDocuments', category: 'document', data: [] }),
  };

  const provider = {
    generateResponse: jest.fn().mockResolvedValue({ text: 'Here is the answer.', inputTokens: 10, outputTokens: 5 }),
    getModelInfo: jest.fn().mockReturnValue({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
    // Only reached for a "weak" domain-guard match (see domain-guard.service.ts);
    // every existing test question here matches a "strong" pattern, so this
    // default is never exercised by them; defaults to true (not the
    // fail-closed path) so a test can opt into the "weak" scenario cleanly.
    classifyRequest: jest.fn().mockResolvedValue({ inDomain: true }),
    // Defaults to "failed" so every existing test above (written against
    // the old pure-keyword router) falls back to routeIntent()'s regex list
    // unchanged; see the "native tool-calling" describe block below for
    // tests of the function-calling path itself and its fallback behavior.
    selectTools: jest.fn().mockResolvedValue({ toolCalls: [], failed: true }),
    streamResponse: jest.fn().mockImplementation(async function* () {
      yield { type: 'text', text: 'Here is ' };
      yield { type: 'text', text: 'the answer.' };
      yield { type: 'usage', inputTokens: 12, outputTokens: 6 };
    }),
  };
  const providerFactory = { getProvider: jest.fn().mockReturnValue(provider), getCloudflareProvider: jest.fn().mockReturnValue(opts.cloudflare ?? null) };

  const aiConnections = { getProviderForUser: jest.fn().mockResolvedValue(null), recordFailure: jest.fn().mockResolvedValue(undefined) };
  const siteRole = { isRestricted: jest.fn().mockResolvedValue(opts.siteRoleRestricted ?? false) };

  const config = { get: jest.fn((key: string) => (key === 'ai.assistant.provider' ? opts.assistantProvider ?? 'auto' : 6)) };

  const alerts = { notify: jest.fn() };
  const svc = new AiService(
    domainGuard,
    usage as unknown as AiUsageService,
    tools as unknown as AiToolsService,
    providerFactory as unknown as ProviderFactory,
    aiConnections as unknown as AiConnectionsService,
    siteRole as unknown as SiteRoleService,
    config as unknown as ConfigService,
    alerts as never,
  );
  return { svc, usage, tools, provider, aiConnections, siteRole, providerFactory, alerts };
}

describe('AiService.ask', () => {
  it('blocks an off-topic question before checking usage or calling the provider', async () => {
    const { svc, usage, provider } = makeService();
    const result = await svc.ask(user, 'project-1', { question: 'Tell me a joke.' });
    expect(result.blocked).toBe(true);
    expect(result.answer).toContain('RealityCapture Engineering Assistant');
    expect(usage.checkAndReserve).not.toHaveBeenCalled(); // a blocked question never costs quota
    expect(provider.generateResponse).not.toHaveBeenCalled();
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ status: 'blocked' }));
  });

  it('throws a quota-exceeded error once the daily limit is reached, for an in-domain question', async () => {
    const { svc, provider } = makeService({ usageAllowed: false, usageReason: 'daily_limit' });
    await expect(svc.ask(user, 'project-1', { question: 'Show me my open RFIs.' }))
      .rejects.toBeInstanceOf(AssistantQuotaExceededError);
    expect(provider.generateResponse).not.toHaveBeenCalled();
  });

  // Real bug (owner-reported, reproduced via production screenshots): a
  // plain \brfi\b regex never matches the plural "RFIs" (no word boundary
  // between "rfi" and "s") so a natural "summarize open RFIs" silently
  // skipped getOpenRfis entirely and the model answered from empty context,
  // indistinguishable from "this project has none." Same bug existed for
  // risk(s) and issue(s).
  it('routes a plural "RFIs" question to getOpenRfis (regression: \\brfi\\b never matched the plural)', async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question: 'Summarize open RFIs.' });
    expect(tools.getOpenRfis).toHaveBeenCalledTimes(1);
  });

  it('routes a plural "risks" question to the risk tools (same regression class)', async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question: 'What are the top risks right now?' });
    expect(tools.getHighRiskIssues).toHaveBeenCalledTimes(1);
    expect(tools.getRiskSummary).toHaveBeenCalledTimes(1);
  });

  // "How many drawings got changed?" used to reach only getFloorPlanDetails,
  // which lists current drawings and has no revision history, so it could
  // never be answered. Change/count wording now goes to getDrawingChanges.
  it.each([
    'How many drawings on site hub got changed?',
    'Which drawings were revised this week?',
    'Any new drawings uploaded recently?',
  ])('routes the drawing change/count question "%s" to getDrawingChanges', async (question) => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question });
    expect(tools.getDrawingChanges).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-1', projectId: 'project-1' }),
    );
    expect(tools.getFloorPlanDetails).not.toHaveBeenCalled();
  });

  // Projects Documents Hub, Phase 4: questions about the other categories reach their own tool.
  it.each([
    'How many method statements are approved?',
    'List the subcontractor materials under review.',
    'Which calculations has the main contractor submitted?',
  ])('routes "%s" to getProjectDocumentsHub', async (question) => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question });
    expect(tools.getProjectDocumentsHub).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'company-1', projectId: 'project-1' }));
  });

  it('keeps a plain drawings listing question on getFloorPlanDetails', async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question: 'Show the floor plans for level 3.' });
    expect(tools.getFloorPlanDetails).toHaveBeenCalledTimes(1);
    expect(tools.getDrawingChanges).not.toHaveBeenCalled();
  });

  it('answers an allowed question, scoping tool calls to the authenticated company and route project', async () => {
    const { svc, tools, provider } = makeService();
    const result = await svc.ask(user, 'project-1', { question: 'Summarize the current project.' });
    expect(result.blocked).toBeUndefined();
    expect(result.answer).toBe('Here is the answer.');
    expect(provider.generateResponse).toHaveBeenCalledTimes(1);
    // Project isolation: every tool call receives companyId from the JWT
    // (not anything client-supplied; AskAssistantDto has no companyId
    // field at all) and projectId from the route param.
    expect(tools.getProjectSummary).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'company-1', projectId: 'project-1' }),
    );
  });

  // Phase 7: input_tokens/output_tokens in ai_usage_log were NULL for every
  // row; generate() discarded GenerateResponseResult's token counts before
  // they reached usage.log(), even though the provider mock above (and every
  // real adapter) already returns them. Locks in that the counts now flow
  // through end to end.
  it('passes the provider-reported token counts through to usage.log()', async () => {
    const { svc, usage } = makeService();
    await svc.ask(user, 'project-1', { question: 'Summarize the current project.' });
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ inputTokens: 10, outputTokens: 5 }));
  });

  it('routes an NCR question to getOpenNcrs', async () => {
    const { svc, tools } = makeService();
    const result = await svc.ask(user, 'project-1', { question: 'Show me open NCRs.' });
    expect(result.blocked).toBeUndefined();
    expect(tools.getOpenNcrs).toHaveBeenCalledTimes(1);
  });

  it('a combined NCR + RFI question calls both tools', async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question: 'Summarize open NCRs and open RFIs.' });
    expect(tools.getOpenNcrs).toHaveBeenCalledTimes(1);
    expect(tools.getOpenRfis).toHaveBeenCalledTimes(1);
  });

  // "Wire everything" (owner request): the remaining data modules (full
  // QAQC record types, Submittals, Transmittals, QA Inspections, and a
  // plain Issues list) are now routed the same deterministic, zero-cost way
  // as RFIs/NCRs above, so the user can ask a plain question instead of
  // navigating to each tab.
  it('routes SOR/WIR/MIR questions to their respective QAQC tools', async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question: 'Are there any open SORs?' });
    await svc.ask(user, 'project-1', { question: 'Show me open WIRs.' });
    await svc.ask(user, 'project-1', { question: 'List open MIRs for this project.' });
    expect(tools.getOpenSors).toHaveBeenCalledTimes(1);
    expect(tools.getOpenWirs).toHaveBeenCalledTimes(1);
    expect(tools.getOpenMirs).toHaveBeenCalledTimes(1);
  });

  it('routes a plain plural "issues" question (no current resource) to getOpenIssues, not getIssueDetails', async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question: 'What open issues do we have?' });
    expect(tools.getOpenIssues).toHaveBeenCalledTimes(1);
    expect(tools.getIssueDetails).not.toHaveBeenCalled();
  });

  it('routes an issue question while viewing a specific issue to getIssueDetails', async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', {
      question: 'Why is this issue overdue?',
      context: { currentResourceType: 'issue', currentResourceId: '11111111-1111-1111-1111-111111111111' },
    });
    expect(tools.getIssueDetails).toHaveBeenCalledTimes(1);
  });

  it('routes a submittals question to getOpenSubmittals', async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question: 'Which submittals are still pending?' });
    expect(tools.getOpenSubmittals).toHaveBeenCalledTimes(1);
  });

  it('routes a transmittals question to getRecentTransmittals', async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question: 'What transmittals have gone out recently?' });
    expect(tools.getRecentTransmittals).toHaveBeenCalledTimes(1);
  });

  it('routes a QA inspections question to getOpenInspections', async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question: 'Are there any pending QA inspections?' });
    expect(tools.getOpenInspections).toHaveBeenCalledTimes(1);
  });

  it('never lets a different company id reach a tool call, regardless of what context the client sends', async () => {
    const { svc, tools } = makeService();
    const otherCompanyUser = { ...user, companyId: 'company-1' }; // companyId always comes from the authenticated user
    await svc.ask(otherCompanyUser, 'project-1', {
      question: 'Summarize the current project.',
      // AskAssistantDto's context only carries currentResourceType/Id, never a companyId;
      // this call shape is the only one the DTO's class-validator whitelist allows through.
      context: { currentResourceType: 'issue', currentResourceId: '11111111-1111-1111-1111-111111111111' },
    });
    const ctxArg = tools.getProjectSummary.mock.calls[0][0];
    expect(ctxArg.companyId).toBe('company-1');
  });

  // CRITICAL regression: AssistantContext.userId must be populated from the
  // authenticated user on every call, not left undefined; it's what lets
  // getOpenRfis/getRfiDetails/getIssueDetails/getOpenIssues/getOpenSubmittals
  // (ai-tools.service.ts) pass it through as the viewer for
  // RfisService/IssuesService/SubmittalsService's own subcontractor-isolation
  // check. Without it, that check silently no-ops and one subcontractor can
  // see another's records through the assistant.
  it("populates ctx.userId from the authenticated user on every tool call", async () => {
    const { svc, tools } = makeService();
    await svc.ask(user, 'project-1', { question: 'Summarize the current project.' });
    const ctxArg = tools.getProjectSummary.mock.calls[0][0];
    expect(ctxArg.userId).toBe('user-1');
  });
});

describe('AiService — weak domain-guard matches get a second opinion', () => {
  it('a "weak" match confirmed in-domain by classifyRequest() proceeds to answer normally', async () => {
    const { svc, provider } = makeService();
    provider.classifyRequest.mockResolvedValue({ inDomain: true });

    const result = await svc.ask(user, 'project-1', { question: 'What building is this for?' });

    expect(provider.classifyRequest).toHaveBeenCalledWith('What building is this for?');
    expect(result.blocked).toBeUndefined();
    expect(provider.generateResponse).toHaveBeenCalledTimes(1);
  });

  it('a "weak" match that classifyRequest() rejects is blocked before any answer is generated', async () => {
    const { svc, provider, usage } = makeService();
    provider.classifyRequest.mockResolvedValue({ inDomain: false, reason: 'classification_unavailable' });

    const result = await svc.ask(user, 'project-1', { question: 'What building is this for?' });

    expect(result.blocked).toBe(true);
    expect(provider.generateResponse).not.toHaveBeenCalled();
    expect(usage.checkAndReserve).not.toHaveBeenCalled(); // never reaches quota: blocked before it
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ status: 'blocked', blockReason: 'weak_match_failed_classification' }));
  });

  it('falls back to the user\'s own connected provider when the platform provider is not configured', async () => {
    const { svc, aiConnections, providerFactory, provider } = makeService();
    providerFactory.getProvider.mockImplementation(() => { throw new Error('CUSTOM_OPENAI_API_KEY is not set.'); });
    const byo = { ...provider, classifyRequest: jest.fn().mockResolvedValue({ inDomain: true }) };
    aiConnections.getProviderForUser.mockResolvedValue(byo);

    const result = await svc.ask(user, 'project-1', { question: 'What building is this for?' });

    expect(byo.classifyRequest).toHaveBeenCalledWith('What building is this for?');
    expect(result.blocked).toBeUndefined();
  });

  it('still blocks when the platform provider is unavailable and the user has no connected provider', async () => {
    const { svc, providerFactory } = makeService();
    providerFactory.getProvider.mockImplementation(() => { throw new Error('CUSTOM_OPENAI_API_KEY is not set.'); });

    const result = await svc.ask(user, 'project-1', { question: 'What building is this for?' });

    expect(result.blocked).toBe(true);
  });

  it('fails closed (blocks) when classifyRequest() itself errors, rather than letting the question through', async () => {
    const { svc, provider } = makeService();
    provider.classifyRequest.mockRejectedValue(new Error('provider timeout'));

    const result = await svc.ask(user, 'project-1', { question: 'What zone is this in?' });

    expect(result.blocked).toBe(true);
    expect(provider.generateResponse).not.toHaveBeenCalled();
  });

  it('a "strong" match never calls classifyRequest() at all -- the common case stays free', async () => {
    const { svc, provider } = makeService();
    await svc.ask(user, 'project-1', { question: 'Show me my open RFIs.' });
    expect(provider.classifyRequest).not.toHaveBeenCalled();
  });
});

describe('AiService — BYO AI (Mode B)', () => {
  it("uses the user's own BYO provider when connected, instead of RealityCapture's own", async () => {
    const { svc, provider, aiConnections, usage } = makeService();
    const byoProvider = {
      generateResponse: jest.fn().mockResolvedValue({ text: 'BYO answer.' }),
      getModelInfo: jest.fn().mockReturnValue({ provider: 'openai', model: 'gpt-4o' }),
    };
    aiConnections.getProviderForUser.mockResolvedValue(byoProvider);

    const result = await svc.ask(user, 'project-1', { question: 'Summarize the current project.' });

    expect(result.answer).toBe('BYO answer.');
    expect(provider.generateResponse).not.toHaveBeenCalled();
    expect(byoProvider.generateResponse).toHaveBeenCalledTimes(1);
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ aiMode: 'byo', provider: 'openai', model: 'gpt-4o' }));
  });

  it("falls back to RealityCapture's own provider when the user has no BYO connection", async () => {
    const { svc, provider, usage } = makeService();
    await svc.ask(user, 'project-1', { question: 'Summarize the current project.' });
    expect(provider.generateResponse).toHaveBeenCalledTimes(1);
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ aiMode: 'realitycapture' }));
  });

  it('BYO mode still goes through the domain guard -- an off-topic question is blocked before any provider call', async () => {
    const { svc, aiConnections } = makeService();
    const byoProvider = { generateResponse: jest.fn(), getModelInfo: jest.fn() };
    aiConnections.getProviderForUser.mockResolvedValue(byoProvider);

    const result = await svc.ask(user, 'project-1', { question: 'Tell me a joke.' });

    expect(result.blocked).toBe(true);
    expect(byoProvider.generateResponse).not.toHaveBeenCalled();
    expect(aiConnections.getProviderForUser).not.toHaveBeenCalled();
  });

  it('falls back to RealityCapture AI (rather than failing the request) when BYO provider resolution itself errors', async () => {
    const { svc, provider, aiConnections } = makeService();
    aiConnections.getProviderForUser.mockRejectedValue(new Error('decrypt failed'));

    const result = await svc.ask(user, 'project-1', { question: 'Summarize the current project.' });

    expect(result.answer).toBe('Here is the answer.');
    expect(provider.generateResponse).toHaveBeenCalledTimes(1);
  });

  // Owner request: a user who has exceeded RealityCapture's own shared
  // daily/per-minute quota must still be able to keep using the assistant
  // by connecting their own paid provider; their own account pays and
  // rate-limits the call, not RealityCapture's. Previously this was broken:
  // usage.checkAndReserve() ran BEFORE the BYO check, so a BYO user was
  // blocked by RealityCapture's quota exactly like a non-BYO user.
  it("a BYO user whose RealityCapture daily quota is already exhausted still gets answered via their own provider", async () => {
    const { svc, aiConnections, usage } = makeService({ usageAllowed: false, usageReason: 'daily_limit' });
    const byoProvider = {
      generateResponse: jest.fn().mockResolvedValue({ text: 'BYO answer, unaffected by the platform quota.' }),
      getModelInfo: jest.fn().mockReturnValue({ provider: 'openai', model: 'gpt-4o' }),
    };
    aiConnections.getProviderForUser.mockResolvedValue(byoProvider);

    const result = await svc.ask(user, 'project-1', { question: 'Summarize the current project.' });

    expect(result.blocked).toBeUndefined();
    expect(result.answer).toBe('BYO answer, unaffected by the platform quota.');
    expect(byoProvider.generateResponse).toHaveBeenCalledTimes(1);
    expect(usage.checkAndReserve).not.toHaveBeenCalled(); // BYO never touches RealityCapture's quota gate
  });

  it('the daily-limit-exceeded message for a non-BYO user mentions connecting their own provider', async () => {
    const { svc } = makeService({ usageAllowed: false, usageReason: 'daily_limit' });
    await expect(svc.ask(user, 'project-1', { question: 'Summarize the current project.' }))
      .rejects.toMatchObject({ message: expect.stringContaining('Connect your own AI provider') });
  });
});

// Owner request, following the plural-matching bug fix: "the assistant must
// understand the full word, part of it, a wrong spelling, like any AI
// model." A fixed keyword regex can never generalize to that; so tool
// selection now goes through the provider's native function-calling
// (selectTools()) first, with the old regex router (routeIntent()) kept
// only as a fallback for when that call itself fails outright.
describe('AiService — native tool-calling (function calling) drives tool selection', () => {
  it("uses the model's own tool selection instead of the keyword router when it succeeds", async () => {
    const { svc, tools, provider } = makeService();
    // A phrasing with no "rfi"/"submittal" substring at all; the old
    // regex router would've fallen through to the generic getProjectSummary
    // default. Only a real model, not a keyword list, could map this to
    // the right tools; mocking the provider's decision here stands in for
    // that real NLU. ("project" keeps it past the domain guard.)
    provider.selectTools.mockResolvedValue({ toolCalls: [{ name: 'getOpenRfis' }, { name: 'getOpenSubmittals' }] });

    await svc.ask(user, 'project-1', { question: "What's still waiting on a response from the design team on this project?" });

    expect(tools.getOpenRfis).toHaveBeenCalledTimes(1);
    expect(tools.getOpenSubmittals).toHaveBeenCalledTimes(1);
  });

  it('passes the full tool catalog (name + description) to the provider', async () => {
    const { svc, provider } = makeService();
    await svc.ask(user, 'project-1', { question: 'Summarize the current project.' });
    const [, catalogArg] = provider.selectTools.mock.calls[0];
    expect(catalogArg).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'getOpenRfis', description: expect.any(String) })]),
    );
  });

  it('ignores a tool name the model returns that is not a real tool (defense in depth against a hallucinated or malformed name)', async () => {
    const { svc, tools, provider } = makeService();
    provider.selectTools.mockResolvedValue({ toolCalls: [{ name: 'deleteAllProjects' }, { name: 'getOpenNcrs' }] });

    await svc.ask(user, 'project-1', { question: 'Anything urgent on this project?' });

    expect(tools.getOpenNcrs).toHaveBeenCalledTimes(1);
  });

  it('respects a genuine "no tool applies" decision from the model rather than forcing a fallback', async () => {
    const { svc, tools, provider } = makeService();
    provider.selectTools.mockResolvedValue({ toolCalls: [] }); // not failed: a real decision
    provider.generateResponse.mockResolvedValue({ text: 'General answer with no project-specific data needed.' });

    const result = await svc.ask(user, 'project-1', { question: 'What does RFI stand for?' });

    expect(result.answer).toBe('General answer with no project-specific data needed.');
    expect(tools.getProjectSummary).not.toHaveBeenCalled();
  });

  it('falls back to the keyword router when selectTools reports failure (no tool-calling support, provider error)', async () => {
    const { svc, tools, provider } = makeService();
    provider.selectTools.mockResolvedValue({ toolCalls: [], failed: true });

    await svc.ask(user, 'project-1', { question: 'Summarize open RFIs.' });

    expect(tools.getOpenRfis).toHaveBeenCalledTimes(1);
  });

  it('falls back to the keyword router when selectTools itself throws', async () => {
    const { svc, tools, provider } = makeService();
    provider.selectTools.mockRejectedValue(new Error('tool-calling not supported by this model'));

    await svc.ask(user, 'project-1', { question: 'Summarize open RFIs.' });

    expect(tools.getOpenRfis).toHaveBeenCalledTimes(1);
  });
});

describe('AiService — role-aware draft blocking (CTO spec sections 16-21)', () => {
  it('declines to draft an RFI for a site-restricted user, with the exact spec decline message, before spending quota or calling the provider', async () => {
    const { svc, provider, usage, siteRole } = makeService({ siteRoleRestricted: true });

    const result = await svc.ask(user, 'project-1', { question: 'Please draft an RFI about the delayed steel delivery.' });

    expect(result.blocked).toBe(true);
    expect(result.answer).toBe(
      'Your current RealityCapture role does not have permission to create RFIs. I can help you review the issue or prepare information for an authorized user.',
    );
    expect(provider.generateResponse).not.toHaveBeenCalled();
    expect(usage.checkAndReserve).not.toHaveBeenCalled();
    expect(siteRole.isRestricted).toHaveBeenCalledWith(user, 'project-1');
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ status: 'blocked', blockReason: 'site_role_restricted' }));
  });

  it('does NOT block an issue draft for the same restricted user -- Issues stay fully enabled', async () => {
    const { svc, tools, provider } = makeService({ siteRoleRestricted: true });
    (tools as Record<string, unknown>).createIssueDraft = jest.fn().mockReturnValue({ tool: 'createIssueDraft', category: 'issue', data: { title: 't' } });
    provider.generateResponse.mockResolvedValue({ text: JSON.stringify({ title: 'Cracked slab', description: 'd', discipline: 'STR', priority: 'high' }) });

    const result = await svc.ask(user, 'project-1', { question: 'Please draft an issue about the cracked slab.' });

    expect(result.blocked).toBeUndefined();
    expect(result.draft?.type).toBe('issue');
  });

  it('does NOT block a snag draft for the same restricted user -- Snagging stays fully enabled', async () => {
    const { svc, tools, provider } = makeService({ siteRoleRestricted: true });
    (tools as Record<string, unknown>).createSnagDraft = jest.fn().mockReturnValue({ tool: 'createSnagDraft', category: 'snag', data: { title: 't' } });
    provider.generateResponse.mockResolvedValue({ text: JSON.stringify({ title: 'Paint touch-up', description: 'd', trade: 'Painting', priority: 'low' }) });

    const result = await svc.ask(user, 'project-1', { question: 'Please draft a snag for the paint touch-up on level 2.' });

    expect(result.blocked).toBeUndefined();
    expect(result.draft?.type).toBe('snag');
  });

  it('an unrestricted user can still draft an RFI normally', async () => {
    const { svc, tools, provider } = makeService({ siteRoleRestricted: false });
    (tools as Record<string, unknown>).createRfiDraft = jest.fn().mockReturnValue({ tool: 'createRfiDraft', category: 'rfi', data: { subject: 's' } });
    provider.generateResponse.mockResolvedValue({ text: JSON.stringify({ subject: 'Steel delivery delay', question: 'q', discipline: 'structural', priority: 'high' }) });

    const result = await svc.ask(user, 'project-1', { question: 'Please draft an RFI about the delayed steel delivery.' });

    expect(result.blocked).toBeUndefined();
    expect(result.draft?.type).toBe('rfi');
  });
});

describe('AiService.ask with streaming', () => {
  it('forwards each text chunk to onDelta, returns the joined answer and logs streamed usage', async () => {
    const { svc, provider, usage } = makeService();
    const deltas: string[] = [];
    const controller = new AbortController();
    const result = await svc.ask(user, 'project-1', { question: 'Summarize the current project.' }, {
      onDelta: (t) => deltas.push(t),
      signal: controller.signal,
    });
    expect(deltas).toEqual(['Here is ', 'the answer.']);
    expect(result.answer).toBe('Here is the answer.');
    expect(provider.generateResponse).not.toHaveBeenCalled();
    expect(provider.streamResponse).toHaveBeenCalledWith(expect.objectContaining({ signal: controller.signal }));
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ status: 'allowed', inputTokens: 12, outputTokens: 6 }));
  });

  it('says so when an answer stopped at the length limit, streamed or not', async () => {
    const { svc, provider } = makeService();
    provider.streamResponse.mockImplementation(async function* () { yield { type: 'text', text: 'S-1' }; yield { type: 'usage', outputTokens: 4096 }; });
    provider.generateResponse.mockResolvedValue({ text: 'S-1', outputTokens: 4096 });
    const deltas: string[] = [];
    const streamed = await svc.ask(user, 'project-1', { question: 'Summarize open RFIs.' }, { onDelta: (t) => deltas.push(t) });
    expect(streamed.answer).toMatch(/^S-1\n\nThis answer was too long and was cut short/);
    expect(deltas.join('')).toBe(streamed.answer);
    await expect(svc.ask(user, 'project-1', { question: 'Summarize open RFIs.' })).resolves.toMatchObject({ answer: streamed.answer });
  });

  it('still enforces the domain guard before streaming anything', async () => {
    const { svc, provider } = makeService();
    const onDelta = jest.fn();
    const result = await svc.ask(user, 'project-1', { question: 'Tell me a joke.' }, { onDelta });
    expect(result.blocked).toBe(true);
    expect(onDelta).not.toHaveBeenCalled();
    expect(provider.streamResponse).not.toHaveBeenCalled();
  });
});

describe('AiService document search', () => {
  it('searches documents with the person\'s own question, not a fixed phrase', async () => {
    const { svc, tools, provider } = makeService();
    provider.selectTools.mockResolvedValue({ toolCalls: [{ name: 'searchProjectDocuments' }] });
    const question = 'Which RFI documents mention the facade glazing spec?';
    await svc.ask(user, 'project-1', { question });
    expect(tools.searchProjectDocuments).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-1' }), question);
  });
});

// User test 19 Dec 2026: the saved Anthropic key ran out of credit; the
// assistant said only "temporarily unavailable", the failed request still
// counted against today's limit, and Settings kept saying "Connected".
describe('AiService: provider out of credit', () => {
  const creditError = new Error('400 {"type":"error","error":{"message":"Your credit balance is too low to access the Anthropic API."}}');

  it('BYO key out of credit: says where to top it up and marks the connection as failing', async () => {
    const { svc, aiConnections } = makeService();
    const byoProvider = {
      generateResponse: jest.fn().mockRejectedValue(creditError),
      streamResponse: jest.fn().mockImplementation(async function* () { throw creditError; }),
      selectTools: jest.fn().mockResolvedValue({ toolCalls: [], failed: true }),
      getModelInfo: jest.fn().mockReturnValue({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
    };
    aiConnections.getProviderForUser.mockResolvedValue(byoProvider);

    const err = await svc.ask(user, 'project-1', { question: 'Summarize the current project.' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    const body = (err as ServiceUnavailableException).getResponse() as { code: string; message: string };
    expect(body.code).toBe('AI_CREDIT_EXHAUSTED');
    expect(body.message).toContain('console.anthropic.com');
    expect(aiConnections.recordFailure).toHaveBeenCalledWith(user.companyId, user.id, body.message);
  });

  it("alerts the owner when M4OS's own key is out of credit, but never for a customer's own key", async () => {
    const platform = makeService();
    platform.provider.generateResponse.mockRejectedValue(creditError);
    await platform.svc.ask(user, 'project-1', { question: 'Summarize the current project.' }).catch(() => undefined);
    expect(platform.alerts.notify).toHaveBeenCalledWith('ai:credit_exhausted',
      expect.objectContaining({ title: 'M4OS AI is out of credit', priority: 'high' }), 6 * 60 * 60 * 1000);

    const byo = makeService();
    byo.aiConnections.getProviderForUser.mockResolvedValue({
      generateResponse: jest.fn().mockRejectedValue(creditError),
      streamResponse: jest.fn().mockImplementation(async function* () { throw creditError; }),
      selectTools: jest.fn().mockResolvedValue({ toolCalls: [], failed: true }),
      getModelInfo: jest.fn().mockReturnValue({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
    });
    await byo.svc.ask(user, 'project-1', { question: 'Summarize the current project.' }).catch(() => undefined);
    expect(byo.alerts.notify).not.toHaveBeenCalled();
  });

  const setUp = (error: Error = creditError, opts: { neurons?: unknown; assistantProvider?: string } = {}) => {
    const cloudflare = {
      streamResponse: jest.fn().mockImplementation(async function* () { yield { type: 'text', text: 'From Cloudflare.' }; yield { type: 'usage', neurons: 60 }; }),
      generateResponse: jest.fn().mockResolvedValue({ text: 'From Cloudflare.', neurons: 60 }),
      selectTools: jest.fn().mockResolvedValue({ toolCalls: [{ name: 'getOpenRfis' }], neurons: 5 }),
      getModelInfo: () => ({ provider: 'cloudflare', model: 'gemma' }),
    };
    const made = makeService({ cloudflare, ...opts });
    const own = {
      generateResponse: jest.fn().mockRejectedValue(error),
      streamResponse: jest.fn().mockImplementation(async function* () { throw error; }),
      selectTools: jest.fn().mockResolvedValue({ toolCalls: [], failed: true }),
      getModelInfo: () => ({ provider: 'anthropic', model: 'claude-sonnet-4-6' }),
    };
    made.aiConnections.getProviderForUser.mockResolvedValue(own);
    return { ...made, cloudflare, own };
  };
  const ask = { question: 'Summarize open RFIs.' };

  it.each([
    ['no credit', creditError, /no credit left/],
    ['a rejected key', new Error('401 invalid x-api-key'), /rejected its saved key/],
  ])('own provider with %s: Cloudflare answers inside the daily limit, and the person is told', async (_name, error, notice) => {
    const { svc, usage, aiConnections, provider } = setUp(error);
    const result = await svc.ask(user, 'project-1', ask);
    expect(result).toMatchObject({ answer: 'From Cloudflare.', toolsUsed: ['getOpenRfis'], notice: expect.stringMatching(notice) });
    expect(usage.checkAndReserve).toHaveBeenCalledTimes(1);
    expect(aiConnections.recordFailure).toHaveBeenCalledTimes(1);
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ status: 'error', aiMode: 'byo' }));
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ status: 'allowed', provider: 'cloudflare', aiMode: 'realitycapture' }));
    expect(provider.generateResponse).not.toHaveBeenCalled();
  });

  it('streams the Cloudflare answer, but never after part of an answer is on the screen or the person left', async () => {
    const ok = setUp();
    const onDelta = jest.fn();
    await expect(ok.svc.ask(user, 'project-1', ask, { onDelta })).resolves.toMatchObject({ answer: 'From Cloudflare.' });
    expect(onDelta.mock.calls.flat().join('')).toBe('From Cloudflare.');

    const partial = setUp();
    partial.own.streamResponse.mockImplementation(async function* () { yield { type: 'text', text: 'There are ' }; throw creditError; });
    await expect(partial.svc.ask(user, 'project-1', ask, { onDelta: jest.fn() })).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(partial.cloudflare.streamResponse).not.toHaveBeenCalled();

    const left = setUp();
    await expect(left.svc.ask(user, 'project-1', ask, { onDelta: jest.fn(), signal: AbortSignal.abort() })).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(left.cloudflare.streamResponse).not.toHaveBeenCalled();
  });

  it('does not switch for a passing fault, or when Cloudflare is off for the assistant', async () => {
    for (const { svc, cloudflare, usage } of [setUp(new Error('503 overloaded')), setUp(creditError, { assistantProvider: 'platform' })]) {
      await expect(svc.ask(user, 'project-1', ask)).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(cloudflare.generateResponse).not.toHaveBeenCalled();
      expect(usage.checkAndReserve).not.toHaveBeenCalled();
    }
  });

  it('never moves to the paid platform provider, and says when the free allowance is used up too', async () => {
    const used = setUp(creditError, { neurons: { refused: 'neuron_limit' } });
    await expect(used.svc.ask(user, 'project-1', ask)).rejects.toThrow(/no credit left, and today's M4OS AI limit is used up too/);
    expect(used.usage.release).toHaveBeenCalledWith(user.id);
    expect(used.provider.generateResponse).not.toHaveBeenCalled();

    const down = setUp();
    down.cloudflare.generateResponse.mockRejectedValue(new Error('timeout'));
    await expect(down.svc.ask(user, 'project-1', ask)).rejects.toThrow(/run out of credit/);
    expect(down.provider.generateResponse).not.toHaveBeenCalled();
  });

  it('platform key failing: the reserved request is given back', async () => {
    const { svc, provider, usage } = makeService();
    provider.generateResponse.mockRejectedValue(creditError);
    provider.streamResponse.mockImplementation(async function* () { throw creditError; });

    await expect(svc.ask(user, 'project-1', { question: 'Summarize the current project.' })).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(usage.checkAndReserve).toHaveBeenCalled();
    expect(usage.release).toHaveBeenCalledWith(user.id);
  });
});

describe('AiService with Cloudflare set up', () => {
  const cloudflare = () => ({
    generateResponse: jest.fn().mockResolvedValue({ text: 'From Cloudflare.', neurons: 60 }),
    classifyRequest: jest.fn().mockResolvedValue({ inDomain: true, neurons: 1 }),
    selectTools: jest.fn().mockResolvedValue({ toolCalls: [{ name: 'getOpenRfis' }], neurons: 5 }),
    getModelInfo: () => ({ provider: 'cloudflare', model: 'gemma' }),
  });
  const question = 'Summarize open RFIs.';

  it('answers from Cloudflare, still inside the per-role quota, and logs it', async () => {
    const { svc, usage, tools, provider } = makeService({ cloudflare: cloudflare() });
    await expect(svc.ask(user, 'project-1', { question })).resolves.toMatchObject({ answer: 'From Cloudflare.' });
    expect(tools.getOpenRfis).toHaveBeenCalledTimes(1);
    expect(usage.checkAndReserve).toHaveBeenCalledTimes(1);
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ status: 'allowed', provider: 'cloudflare', aiMode: 'realitycapture' }));
    expect(provider.generateResponse).not.toHaveBeenCalled();
  });

  it("leaves Cloudflare out when switched off, and for a person's own provider", async () => {
    const cf = cloudflare();
    const off = makeService({ cloudflare: cf, assistantProvider: 'platform' });
    await expect(off.svc.ask(user, 'project-1', { question })).resolves.toMatchObject({ answer: 'Here is the answer.' });
    const byo = makeService({ cloudflare: cf });
    byo.aiConnections.getProviderForUser.mockResolvedValue(byo.provider);
    await expect(byo.svc.ask(user, 'project-1', { question })).resolves.toMatchObject({ answer: 'Here is the answer.' });
    expect(cf.generateResponse).not.toHaveBeenCalled();
    expect(byo.usage.reserveNeurons).not.toHaveBeenCalled();
  });

  it('says clearly that the free allowance is used up, and does not count the question', async () => {
    const { svc, usage, providerFactory } = makeService({ cloudflare: cloudflare(), neurons: { refused: 'neuron_limit' } });
    providerFactory.getProvider.mockImplementation(() => { throw new Error('not configured'); });
    const failed = svc.ask(user, 'project-1', { question });
    await expect(failed).rejects.toBeInstanceOf(AssistantQuotaExceededError);
    await expect(failed).rejects.toThrow(/today's free allowance/);
    expect(usage.release).toHaveBeenCalledWith('user-1');
    expect(usage.log).toHaveBeenCalledWith(expect.objectContaining({ status: 'blocked', blockReason: 'neuron_limit' }));
  });

  it('does not call a borderline question off-topic just because the allowance is used up', async () => {
    const { svc, providerFactory } = makeService({ cloudflare: cloudflare(), neurons: { refused: 'neuron_limit' } });
    providerFactory.getProvider.mockImplementation(() => { throw new Error('not configured'); });
    await expect(svc.ask(user, 'project-1', { question: 'What building is this for?' })).rejects.toThrow(/today's free allowance/);
  });
});
