import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { OwnerAlertsService } from '../../common/alerts/owner-alerts.service';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '@engineeringos/types';
import { DomainGuardService } from './domain-guard.service';
import { AiUsageService } from '../ai-platform/usage/ai-usage.service';
import { AiToolsService, type AssistantContext, type ToolResult } from './ai-tools.service';
import { ProviderFactory } from '../ai-platform/providers/provider.factory';
import { AiConnectionsService } from '../ai-connections/ai-connections.service';
import { SiteRoleService } from '../../common/authorization/site-role.service';
import { AI_SYSTEM_PROMPT } from './ai-system-prompt';
import { ContextMarkupFilter, stripContextMarkup } from './answer-sanitizer';
import { AiAllowanceUsedError, ALLOWANCE_USED, CloudflareFirstProvider } from '../ai-platform/providers/cloudflare-first.provider';
import { describeAiProviderError } from '../ai-platform/providers/provider-errors';
import type { AskAssistantDto } from './dto/ask-assistant.dto';
import type { AIMessage, AIProvider, ToolDefinition } from '../ai-platform/providers/ai-provider.interface';
import { errorMessage } from '../../common/exceptions/error-message';

export interface AskAssistantResult {
  answer: string;
  blocked?: boolean;
  draft?: { type: 'rfi' | 'issue' | 'snag'; fields: Record<string, unknown> };
  toolsUsed: string[];
  // Shown under the answer: M4OS AI answered because the person's own provider could not.
  notice?: string;
  remainingQuota: { dailyUsed: number; dailyLimit: number };
}

// generate()/generateDraft()'s internal return shape also carries the
// provider's reported token counts so ask() can record them in ai_usage_log
// (input_tokens/output_tokens). Not part of the public AskAssistantResult:
// token counts are an internal cost signal the client doesn't need.
type GenerateOutcome = Omit<AskAssistantResult, 'remainingQuota'> & {
  inputTokens?: number;
  outputTokens?: number;
};

// Site-restricted roles (Site Engineer, Construction Manager, Project Engineer;
// see SiteRoleService) work fully in Issues and Snagging, so AI
// drafts for those stay enabled, but they cannot create RFIs: the assistant
// declines an RFI draft for them with this message rather than producing a
// draft the create endpoint would reject.
const RFI_DRAFT_RESTRICTED_MESSAGE = 'Your current RealityCapture role does not have permission to create RFIs. I can help you review the issue or prepare information for an authorized user.';

// Streaming hooks for ask(): `onDelta` receives answer text as the provider
// generates it; `signal` aborts the provider call (browser disconnected).
// Drafts (structured RFI/issue/snag fields) aren't streamed: they arrive in
// the final result only.
export interface AskStreamOptions {
  onDelta: (text: string) => void;
  signal?: AbortSignal;
}

export class AssistantQuotaExceededError extends Error {
  constructor(message: string, public readonly reason: 'daily_limit' | 'rate_limit') { super(message); }
}

const ALLOWANCE_USED_MESSAGE = "M4OS AI has used today's free allowance. It starts again at 00:00 UTC (4:00 am in the UAE). To continue now, connect your own AI provider in Settings.";

const switchNotice = (kind: 'credit_exhausted' | 'key_rejected') => (kind === 'credit_exhausted'
  ? 'Your own AI provider has no credit left, so M4OS AI answered this question. Top up your provider or disconnect it in Settings > AI provider.'
  : 'Your own AI provider rejected its saved key, so M4OS AI answered this question. Enter a new key or disconnect it in Settings > AI provider.');

// Prevents retrieved/stored free-text (an issue description, an RFI
// question someone typed) from forging a closing </context> tag and
// injecting fake instructions into the prompt; same mitigation the
// Python ai-service's old /assistant/ endpoint used, ported here since
// this Gateway now owns prompt construction. Applied to every string value
// pulled from a tool result before it's ever concatenated into the prompt.
function escapeForContext(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(/</g, '‹').replace(/>/g, '›');
  if (Array.isArray(value)) return value.map(escapeForContext);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, escapeForContext(v)]));
  }
  return value;
}

function buildContextBlock(results: ToolResult[]): string {
  if (results.length === 0) return 'No matching project data was found for this question.';
  return results
    .map((r) => `<context type="${r.tool}">${JSON.stringify(escapeForContext(r.data))}</context>`)
    .join('\n');
}

// Every read-tool the model can be offered via native function-calling (see
// resolveToolNames() below): the model picks from this exact list, so a
// name here that doesn't exist in runTool()'s switch would silently no-op;
// KNOWN_TOOL_NAMES guards against that plus any hallucinated name outright.
// No arguments are declared (see ai-provider.interface.ts's header comment);
// runTool() itself resolves currentResourceId-dependent arguments from
// AssistantContext, so a "Details" tool is still safe to expose even when
// nothing is currently being viewed (it falls back to the matching "Open"
// list tool, exactly like the regex router it replaces).
// Room for a full answer over many records: 2048 ends a drawing list after about 50 lines.
const ANSWER_MAX_TOKENS = 4096;
// A list that stops at the limit looks complete, so the answer says it is not.
const cutShort = (outputTokens?: number) => ((outputTokens ?? 0) >= ANSWER_MAX_TOKENS
  ? '\n\nThis answer was too long and was cut short, so the list above is incomplete. Ask about a smaller part, or open the register for the full list.'
  : '');

const TOOL_CATALOG: ToolDefinition[] = [
  { name: 'getProjectSummary', description: 'Overview of the current project: name, code, status, member count, open issue count, start/end dates.' },
  { name: 'getOpenRfis', description: 'List of open RFIs (Requests for Information) on this project.' },
  { name: 'getRfiDetails', description: 'Full details of the specific RFI the user is currently viewing in the app.' },
  { name: 'getOpenNcrs', description: 'List of open NCRs (Non-Conformance Reports, a QAQC record type) on this project.' },
  { name: 'getOpenSors', description: 'List of open SORs (Site Observation Reports, a QAQC record type) on this project.' },
  { name: 'getOpenWirs', description: 'List of open WIRs (Work Inspection Requests, a QAQC record type) on this project.' },
  { name: 'getOpenMirs', description: 'List of open MIRs (Material Inspection Requests, a QAQC record type) on this project.' },
  { name: 'getOpenIssues', description: 'List of open issues on this project.' },
  { name: 'getIssueDetails', description: 'Full details of the specific issue the user is currently viewing in the app.' },
  { name: 'getOpenSubmittals', description: 'Submittals still awaiting a review outcome (submitted or under review) on this project.' },
  { name: 'getRecentTransmittals', description: 'Most recently sent transmittals on this project.' },
  { name: 'getOpenInspections', description: 'QA inspections that are scheduled or in progress (not yet completed) on this project.' },
  { name: 'getOpenSnags', description: 'List of open snag/punch-list items on this project.' },
  { name: 'getSnagDetails', description: 'Full details of the specific snag item the user is currently viewing in the app.' },
  { name: 'getFloorPlanDetails', description: 'Listing of the current drawings/floor plans for this project, per level. Not for counting changes.' },
  { name: 'getSiteDrawings', description: 'The project drawing register (Drawings page / Site Drawing Hub): total number of drawings, count per workflow/review status, and each drawing with number, title, discipline, level, revision, consultant status and whether M4 Engineering released it for construction. Use for "which drawings can be used on site / built from", "how many drawings", "which drawings are under review / approved", "list drawings".' },
  { name: 'getProjectDocumentsHub', description: 'The Projects Documents Hub categories other than drawings: main contractor materials, subcontractor materials, main contractor calculations, subcontractor calculations and method statements. Per category: total, count per discipline, and each document with number, title, discipline, contractor, submitted by, revision and status. Each category is counted separately; never add them to the drawing count. Use for questions about materials, material submittals, calculations, method statements or contractor documents.' },
  { name: 'getDrawingChanges', description: 'How many drawings were revised or newly added (today, last 7 days, last 30 days, all time), per level, plus the most recent revisions with revision from/to. Use for "how many drawings changed / were revised / were updated / are new" questions.' },
  { name: 'getRiskSummary', description: "Executive summary of this project's risk posture." },
  { name: 'getHighRiskIssues', description: 'The highest-scoring risk items on this project.' },
  { name: 'getRiskForCurrentResource', description: 'Risk explanation for the specific issue/RFI/snag item the user is currently viewing -- only useful when the user is viewing one and asks something like "why is this high risk?".' },
  { name: 'getProgressSummary', description: 'Recent progress summary: new captures, new/closed/overdue issues, blockers, overall completion percent.' },
  { name: 'getOverdueItems', description: 'Count of overdue RFIs, issues, and snags on this project.' },
  { name: 'getLatestReports', description: 'Latest inspection/report documents uploaded to this project.' },
  { name: 'searchProjectDocuments', description: "Semantic search over this project's documents, captures, issues, and timeline." },
];
const KNOWN_TOOL_NAMES = new Set(TOOL_CATALOG.map((t) => t.name));

// Deterministic, zero-cost intent routing; still the first thing checked,
// for two jobs native tool-calling must NOT take over:
//   1. Draft-intent detection, which the role-aware block in ask() (step
//      1.5) needs BEFORE a provider call is ever made, let alone one that
//      costs quota.
//   2. A safety-net list of read-tools, used by resolveToolNames() below
//      only if the model-driven selection call itself fails outright (no
//      tool-calling support, network error): never because the model
//      legitimately decided no tool applies.
// Checked in order; draft intents are checked first since "draft an RFI
// about this issue" would otherwise also match the plain RFI-lookup pattern
// below.
type Intent =
  | { kind: 'draft_rfi' } | { kind: 'draft_issue' } | { kind: 'draft_snag' }
  | { kind: 'tools'; tools: string[] };

function routeIntent(question: string, ctx: AssistantContext): Intent {
  const q = question.toLowerCase();
  const wantsDraft = /\b(draft|write|create|raise|log|compose)\b/.test(q);

  // (s)? on every noun below; a plain \bword\b regex does NOT match the
  // plural ("rfis" has no word boundary between "rfi" and "s"), and a user
  // asking "summarize open RFIs" almost always uses the plural. This was a
  // real, confirmed bug (not a hypothetical): it silently dropped the
  // intended tool call and let the model answer with an empty context
  // instead, indistinguishable from "this project has none."
  if (wantsDraft && /\brfi(s)?\b/.test(q)) return { kind: 'draft_rfi' };
  if (wantsDraft && /\bsnag/.test(q)) return { kind: 'draft_snag' };
  if (wantsDraft && /\bissue(s)?\b/.test(q)) return { kind: 'draft_issue' };

  const tools: string[] = [];
  if (ctx.currentResourceType && ctx.currentResourceId && /\brisk(s)?\b|\bwhy\b/.test(q)) tools.push('getRiskForCurrentResource');
  if (/\brfi(s)?\b/.test(q)) tools.push(ctx.currentResourceType === 'rfi' ? 'getRfiDetails' : 'getOpenRfis');
  if (/\bncr(s)?\b/.test(q)) tools.push('getOpenNcrs');
  if (/\bsor(s)?\b/.test(q)) tools.push('getOpenSors');
  if (/\bwir(s)?\b/.test(q)) tools.push('getOpenWirs');
  if (/\bmir(s)?\b/.test(q)) tools.push('getOpenMirs');
  if (/\bsnag/.test(q)) tools.push(ctx.currentResourceType === 'snag_item' && ctx.currentResourceId ? 'getSnagDetails' : 'getOpenSnags');
  if (/\brisk(s)?\b|\bhigh[\s-]risk\b/.test(q)) tools.push('getHighRiskIssues', 'getRiskSummary');
  if (/\bissue(s)?\b/.test(q)) tools.push(ctx.currentResourceType === 'issue' && ctx.currentResourceId ? 'getIssueDetails' : 'getOpenIssues');
  if (/\bsubmittal(s)?\b/.test(q)) tools.push('getOpenSubmittals');
  if (/\btransmittal(s)?\b/.test(q)) tools.push('getRecentTransmittals');
  if (/\binspection(s)?\b/.test(q)) tools.push('getOpenInspections');
  if (/\bfloor\s?plan|\bdrawing(s)?\b/.test(q)) {
    // Counting / "what changed" questions need the revision history; plain
    // "which drawings cover level 3?" keeps the current-drawings listing.
    const asksAboutChange = /\b(chang\w*|revis\w*|updat\w*|modif\w*|amend\w*|new|upload\w*|how many|count|number of|latest|recent\w*)\b/.test(q);
    tools.push('getSiteDrawings', asksAboutChange ? 'getDrawingChanges' : 'getFloorPlanDetails');
  }
  // Projects Documents Hub categories besides drawings (materials, calculations, method statements).
  if (/\bmaterial(s)?\b|\bcalc(ulation)?s?\b|\bmethod\s+statement(s)?\b|\bdocuments?\s+hub\b/.test(q)) tools.push('getProjectDocumentsHub');
  if (/\boverdue\b/.test(q)) tools.push('getOverdueItems');
  if (/\bprogress\b/.test(q)) tools.push('getProgressSummary');
  if (/\breport(s)?\b/.test(q)) tools.push('getLatestReports');
  if (/\bdocument(s)?\b/.test(q)) tools.push('searchProjectDocuments');
  if (tools.length === 0 || /\bsummar(y|ize|ise)\b/.test(q)) tools.push('getProjectSummary');

  return { kind: 'tools', tools: Array.from(new Set(tools)).slice(0, 4) };
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly domainGuard: DomainGuardService,
    private readonly usage: AiUsageService,
    private readonly tools: AiToolsService,
    private readonly providerFactory: ProviderFactory,
    private readonly aiConnections: AiConnectionsService,
    private readonly siteRole: SiteRoleService,
    private readonly config: ConfigService,
    private readonly alerts?: OwnerAlertsService,
  ) {}

  // Spec sections 5-8: a user's own BYO AI connection, when present, answers
  // in their place; it never bypasses the domain guard, tools, permissions
  // or draft-then-confirm flow above/below it, it only changes which model
  // runs and who pays for it. Falls back to RealityCapture's own provider
  // (platformProvider() below) when the user has no connection configured.
  private async resolveProvider(user: AuthenticatedUser): Promise<{ provider: AIProvider; mode: 'realitycapture' | 'byo' }> {
    const byo = await this.aiConnections.getProviderForUser(user.companyId, user.id).catch((err: unknown) => {
      this.logger.warn(`BYO provider resolution failed, falling back to RealityCapture AI: ${errorMessage(err)}`);
      return null;
    });
    if (byo) return { provider: byo, mode: 'byo' };
    return { provider: this.platformProvider(), mode: 'realitycapture' };
  }

  // null when it is not set up, or ASSISTANT_AI_PROVIDER=platform skips it.
  private cloudflare(): AIProvider | null {
    return this.config.get<string>('ai.assistant.provider') === 'platform' ? null : this.providerFactory.getCloudflareProvider();
  }

  // Cloudflare Workers AI first when it is set up, then AI_PROVIDER.
  private platformProvider(): AIProvider {
    const cloudflare = this.cloudflare();
    if (!cloudflare) return this.providerFactory.getProvider();
    return new CloudflareFirstProvider(cloudflare, this.usage, () => this.providerFactory.getProvider());
  }

  // Answers when a person's own provider has no credit or rejects its key. Only Cloudflare's free allowance:
  // never AI_PROVIDER, which the platform may pay for (docs/AI_USAGE_AND_COST_POLICY.md). null when it is off.
  private freeProvider(): AIProvider | null {
    const cloudflare = this.cloudflare();
    return cloudflare && new CloudflareFirstProvider(cloudflare, this.usage, () => { throw new Error('Cloudflare only'); });
  }

  private allowanceUsed(user: AuthenticatedUser, projectId: string): AssistantQuotaExceededError {
    this.usage.log({
      companyId: user.companyId, projectId, userId: user.id, userRole: user.companyRole,
      status: 'blocked', provider: 'cloudflare', blockReason: 'neuron_limit',
    });
    return new AssistantQuotaExceededError(ALLOWANCE_USED_MESSAGE, 'daily_limit');
  }

  async getRemainingQuota(user: AuthenticatedUser) {
    return this.usage.getRemaining(user.id, user.companyRole);
  }

  // See the 1.6 call site's comment: a cheap LLM classification used only
  // for "weak" domain-guard matches, always on RealityCapture's own
  // provider. Fails closed; any error getting or calling the provider is
  // treated as "not in domain" rather than risking a false allow.
  private async classifyBorderline(question: string, user: AuthenticatedUser, projectId: string): Promise<boolean> {
    // Platform provider first. If it is unavailable (not configured, or the call errored), fall back to the
    // user's own connected provider for this one-word scope check, so a missing platform key can no longer
    // block every weak-match question for users who connected their own AI. Still fails closed when neither
    // can classify.
    let allowanceUsed = false;
    try {
      const result = await this.platformProvider().classifyRequest(question);
      allowanceUsed = result.reason === ALLOWANCE_USED;
      if (result.inDomain || (result.reason !== 'classification_unavailable' && !allowanceUsed)) return result.inDomain;
    } catch (err) {
      this.logger.warn(`classifyBorderline: platform provider unavailable: ${errorMessage(err)}`);
    }
    try {
      const byo = await this.aiConnections.getProviderForUser(user.companyId, user.id);
      if (byo) return (await byo.classifyRequest(question)).inDomain;
    } catch (err) {
      this.logger.warn(`classifyBorderline failed, defaulting to blocked: ${errorMessage(err)}`);
      return false;
    }
    // Say why, instead of calling a fair question off-topic.
    if (allowanceUsed) throw this.allowanceUsed(user, projectId);
    return false;
  }

  async ask(user: AuthenticatedUser, projectId: string, dto: AskAssistantDto, stream?: AskStreamOptions): Promise<AskAssistantResult> {
    const ctx: AssistantContext = {
      companyId: user.companyId,
      projectId,
      userId: user.id,
      currentResourceType: dto.context?.currentResourceType,
      currentResourceId: dto.context?.currentResourceId,
    };

    // ── 1. Domain guard; runs before anything else costs money or quota ──
    // Not treated as an error: it's a normal, successful response that
    // happens to decline an out-of-scope question, so the frontend can
    // render it in the conversation like any other assistant turn, just
    // styled distinctly via `blocked`.
    const guard = this.domainGuard.evaluate(dto.question);
    if (!guard.inDomain) {
      this.usage.log({
        companyId: user.companyId, projectId, userId: user.id, userRole: user.companyRole,
        status: 'blocked', blockReason: guard.reason,
      });
      const remaining = await this.usage.getRemaining(user.id, user.companyRole);
      return { answer: DomainGuardService.REJECTION_MESSAGE, blocked: true, toolsUsed: [], remainingQuota: remaining };
    }

    // ── 1.5 Role-aware draft blocking; deterministic, same zero-cost
    // philosophy as the domain guard: a restricted-role user asking for an
    // RFI draft is declined before it ever reaches usage limits or a
    // provider call (see RFI_DRAFT_RESTRICTED_MESSAGE). Issues and Snagging stay
    // fully enabled for these roles, so only an RFI draft intent is checked.
    const intent = routeIntent(dto.question, ctx);
    if (intent.kind === 'draft_rfi' && await this.siteRole.isRestricted(user, projectId)) {
      this.usage.log({
        companyId: user.companyId, projectId, userId: user.id, userRole: user.companyRole,
        status: 'blocked', blockReason: 'site_role_restricted',
      });
      const remaining = await this.usage.getRemaining(user.id, user.companyRole);
      return { answer: RFI_DRAFT_RESTRICTED_MESSAGE, blocked: true, toolsUsed: [], remainingQuota: remaining };
    }

    // ── 1.6 Second opinion for a "weak" domain match; the regex guard
    // above matched only a word that's real construction vocabulary but
    // also common in everyday English (see domain-guard.service.ts's
    // header comment), so before spending quota or answering, confirm with
    // one cheap classifyRequest() call. Runs on RealityCapture's own provider and,
    // only if that is unavailable, on the user's connected one; it is the platform enforcing
    // its own scope commitment, not a billable part of the answer. Fails
    // closed: if classification itself can't be attempted (no provider
    // configured) or the call errors, the question is blocked rather than
    // silently let through; same "ambiguous defaults to blocked"
    // philosophy as the regex guard itself.
    if (guard.strength === 'weak' && !(await this.classifyBorderline(dto.question, user, projectId))) {
      this.usage.log({
        companyId: user.companyId, projectId, userId: user.id, userRole: user.companyRole,
        status: 'blocked', blockReason: 'weak_match_failed_classification',
      });
      const remaining = await this.usage.getRemaining(user.id, user.companyRole);
      return { answer: DomainGuardService.REJECTION_MESSAGE, blocked: true, toolsUsed: [], remainingQuota: remaining };
    }

    // ── 2. Resolve provider BEFORE usage limits; a user with their own
    // connected BYO provider (Mode B) pays and rate-limits on their own
    // account, not RealityCapture's shared one, so they must never be
    // blocked by RealityCapture's quota. Only a request actually running on
    // RealityCapture's own shared provider is gated by AiUsageService below.
    const { provider, mode } = await this.resolveProvider(user);
    return this.answer(user, ctx, dto, intent, provider, mode, stream);
  }

  private async answer(
    user: AuthenticatedUser, ctx: AssistantContext, dto: AskAssistantDto, intent: Intent,
    provider: AIProvider, mode: 'realitycapture' | 'byo', stream?: AskStreamOptions,
  ): Promise<AskAssistantResult> {
    const { projectId } = ctx;
    let reservation: { dailyUsed: number; dailyLimit: number };
    if (mode === 'realitycapture') {
      const check = await this.usage.checkAndReserve(user.id, user.companyRole);
      if (!check.allowed) {
        this.usage.log({
          companyId: user.companyId, projectId, userId: user.id, userRole: user.companyRole,
          status: 'blocked', blockReason: check.reason,
        });
        const message = check.reason === 'daily_limit'
          ? "You've reached your AI usage limit for today. Connect your own AI provider in Settings to continue without this limit, or try again tomorrow."
          : "You're sending requests too quickly. Please wait a moment and try again.";
        throw new AssistantQuotaExceededError(message, check.reason!);
      }
      reservation = check;
    } else {
      // BYO: never gated, but still report the user's current
      // RealityCapture-quota standing so the UI's "X / Y requests today"
      // indicator stays meaningful even though it no longer limits them.
      reservation = await this.usage.getRemaining(user.id, user.companyRole);
    }

    const startedAt = Date.now();
    let started = false;
    const tracked = stream && { ...stream, onDelta: (text: string) => { started = true; stream.onDelta(text); } };
    try {
      const { inputTokens, outputTokens, ...result } = await this.generate(provider, intent, ctx, dto, tracked);
      this.usage.log({
        companyId: user.companyId, projectId, userId: user.id, userRole: user.companyRole,
        status: 'allowed', category: result.toolsUsed[0],
        provider: provider.getModelInfo().provider,
        model: provider.getModelInfo().model,
        aiMode: mode,
        latencyMs: Date.now() - startedAt,
        inputTokens, outputTokens,
      });
      return { ...result, remainingQuota: { dailyUsed: reservation.dailyUsed, dailyLimit: reservation.dailyLimit } };
    } catch (err) {
      if (err instanceof AiAllowanceUsedError) {
        await this.usage.release(user.id);
        throw this.allowanceUsed(user, projectId);
      }
      this.usage.log({
        companyId: user.companyId, projectId, userId: user.id, userRole: user.companyRole,
        status: 'error', aiMode: mode, latencyMs: Date.now() - startedAt,
        errorMessage: errorMessage(err),
      });
      this.logger.error(`AI generate() failed: ${errorMessage(err)}`);
      const providerName = provider.getModelInfo().provider;
      const info = describeAiProviderError(err, mode, providerName);
      if (mode === 'realitycapture') await this.usage.release(user.id);
      // M4OS's own key (not a customer's BYO key) has run out: every free-allowance user is affected until it is
      // topped up, so the owner hears about it, at most once every 6 hours.
      if (mode === 'realitycapture' && info.kind === 'credit_exhausted') {
        this.alerts?.notify('ai:credit_exhausted', {
          title: 'M4OS AI is out of credit',
          message: `The ${providerName} account behind M4OS AI has no credit left, so the assistant is failing for everyone on the free allowance. Top it up in the provider's billing page.`,
          priority: 'high',
          tags: ['money_with_wings'],
        }, 6 * 60 * 60 * 1000);
      }
      // A BYO key that ran out of credit or was rejected is recorded on the
      // connection, so Settings > AI provider stops saying "Connected".
      if (mode === 'byo' && (info.kind === 'credit_exhausted' || info.kind === 'key_rejected')) {
        await this.aiConnections.recordFailure(user.companyId, user.id, info.message).catch(() => undefined);
        const free = this.freeProvider();
        // Nothing on the screen yet, and the person is still waiting.
        if (free && !started && !stream?.signal?.aborted) {
          try {
            const result = await this.answer(user, ctx, dto, intent, free, 'realitycapture', stream);
            return { ...result, notice: switchNotice(info.kind) };
          } catch (freeErr) {
            if (freeErr instanceof AssistantQuotaExceededError) {
              throw freeErr.reason === 'rate_limit' ? freeErr : new AssistantQuotaExceededError(
                `${info.kind === 'credit_exhausted' ? 'Your own AI provider has no credit left' : 'Your own AI provider rejected its saved key'}, and today's M4OS AI limit is used up too. Fix your provider in Settings > AI provider, or try again tomorrow.`,
                'daily_limit',
              );
            }
          }
        }
      }
      throw new ServiceUnavailableException({ code: info.code, message: info.message });
    }
  }

  private async generate(provider: AIProvider, intent: Intent, ctx: AssistantContext, dto: AskAssistantDto, stream?: AskStreamOptions): Promise<GenerateOutcome> {
    if (intent.kind === 'draft_rfi' || intent.kind === 'draft_issue' || intent.kind === 'draft_snag') {
      return this.generateDraft(provider, intent.kind, ctx, dto.question);
    }

    const toolNames = await this.resolveToolNames(provider, dto.question, intent.tools);
    const toolResults = (await Promise.all(
      toolNames.map((name) => this.runTool(ctx, name, dto.question)),
    )).filter((r): r is ToolResult => r !== null);

    const contextBlock = buildContextBlock(toolResults);
    const systemPrompt = `${AI_SYSTEM_PROMPT}\n\nCurrent project data:\n${contextBlock}`;

    const maxTurns = this.config.get<number>('ai.maxConversationTurns') ?? 6;
    const history: AIMessage[] = (dto.conversationHistory ?? []).slice(-maxTurns);
    const messages: AIMessage[] = [...history, { role: 'user', content: dto.question }];

    const toolsUsed = toolResults.map((r) => r.tool);
    if (stream) {
      let answer = '';
      let inputTokens: number | undefined;
      let outputTokens: number | undefined;
      // Some models echo the <context> block back; keep that markup off the
      // screen even though the text is streamed as it arrives.
      const filter = new ContextMarkupFilter();
      const emit = (text: string) => {
        if (!text) return;
        answer += text;
        stream.onDelta(text);
      };
      for await (const chunk of provider.streamResponse({ systemPrompt, messages, maxTokens: ANSWER_MAX_TOKENS, signal: stream.signal })) {
        if (chunk.type === 'text') {
          emit(filter.push(chunk.text));
        } else {
          inputTokens = chunk.inputTokens;
          outputTokens = chunk.outputTokens;
        }
      }
      emit(filter.flush() + cutShort(outputTokens));
      return { answer, toolsUsed, inputTokens, outputTokens };
    }

    const { text, inputTokens, outputTokens } = await provider.generateResponse({ systemPrompt, messages, maxTokens: ANSWER_MAX_TOKENS });
    return { answer: stripContextMarkup(text) + cutShort(outputTokens), toolsUsed, inputTokens, outputTokens };
  }

  // Owner request, following the plural-matching bug: "the assistant must
  // understand the full word, part of it, a wrong spelling, like any AI
  // model." A fixed keyword regex can never fully solve that; it only
  // ever recognizes the exact synonyms someone thought to add. Native
  // function-calling hands the decision to the model's own NLU instead: it
  // reads the actual question (typos, partial words, unexpected phrasing
  // and all) and picks which of TOOL_CATALOG apply, the same way "any AI
  // model" would. `legacyTools`: routeIntent()'s old regex-derived list;
  // is used only if the call to the provider itself fails outright (no
  // tool-calling support, network error); a provider that works but
  // legitimately decides nothing applies returns toolCalls: [] and that
  // empty answer is respected, not overridden.
  private async resolveToolNames(provider: AIProvider, question: string, legacyTools: string[]): Promise<string[]> {
    try {
      const result = await provider.selectTools(question, TOOL_CATALOG);
      if (result.failed) {
        this.logger.warn('selectTools failed, falling back to keyword routing');
        return legacyTools;
      }
      const names = Array.from(new Set(result.toolCalls.map((c) => c.name))).filter((name) => KNOWN_TOOL_NAMES.has(name));
      return names.slice(0, 6);
    } catch (err) {
      this.logger.warn(`selectTools threw, falling back to keyword routing: ${errorMessage(err)}`);
      return legacyTools;
    }
  }

  private async runTool(ctx: AssistantContext, name: string, question = ''): Promise<ToolResult | null> {
    try {
      switch (name) {
        case 'getProjectSummary': return await this.tools.getProjectSummary(ctx);
        case 'getOpenRfis': return await this.tools.getOpenRfis(ctx);
        case 'getOpenNcrs': return await this.tools.getOpenNcrs(ctx);
        case 'getOpenSors': return await this.tools.getOpenSors(ctx);
        case 'getOpenWirs': return await this.tools.getOpenWirs(ctx);
        case 'getOpenMirs': return await this.tools.getOpenMirs(ctx);
        case 'getRfiDetails': return ctx.currentResourceId ? await this.tools.getRfiDetails(ctx, ctx.currentResourceId) : await this.tools.getOpenRfis(ctx);
        case 'getHighRiskIssues': return await this.tools.getHighRiskIssues(ctx);
        case 'getIssueDetails': return ctx.currentResourceId ? await this.tools.getIssueDetails(ctx, ctx.currentResourceId) : await this.tools.getOpenIssues(ctx);
        case 'getOpenIssues': return await this.tools.getOpenIssues(ctx);
        case 'getOpenSubmittals': return await this.tools.getOpenSubmittals(ctx);
        case 'getRecentTransmittals': return await this.tools.getRecentTransmittals(ctx);
        case 'getOpenInspections': return await this.tools.getOpenInspections(ctx);
        case 'getOpenSnags': return await this.tools.getOpenSnags(ctx);
        case 'getSnagDetails': return ctx.currentResourceId ? await this.tools.getSnagDetails(ctx, ctx.currentResourceId) : await this.tools.getOpenSnags(ctx);
        case 'getSiteDrawings': return await this.tools.getSiteDrawings(ctx);
        case 'getFloorPlanDetails': return await this.tools.getFloorPlanDetails(ctx);
        case 'getDrawingChanges': return await this.tools.getDrawingChanges(ctx);
        case 'getProjectDocumentsHub': return await this.tools.getProjectDocumentsHub(ctx);
        case 'getRiskSummary': return await this.tools.getRiskSummary(ctx);
        case 'getRiskForCurrentResource': return await this.tools.getRiskForCurrentResource(ctx);
        case 'getProgressSummary': return await this.tools.getProgressSummary(ctx);
        case 'getOverdueItems': return await this.tools.getOverdueItems(ctx);
        case 'getLatestReports': return await this.tools.getLatestReports(ctx);
        // Search with the person's own question: a fixed query (it used to be
        // the literal 'project documents') ranked every question's results
        // the same way, so document answers were rarely about what was asked.
        case 'searchProjectDocuments': return await this.tools.searchProjectDocuments(ctx, question || 'project documents');
        default: return null;
      }
    } catch (err) {
      this.logger.warn(`Tool ${name} failed: ${errorMessage(err)}`);
      return null;
    }
  }

  // Draft generation: gathers whatever context tool is
  // relevant (the issue currently being viewed, if any), asks the provider
  // for STRICT JSON matching the draft schema, and returns it as a
  // structured draft; never prose, never a direct write. If the model
  // doesn't return parseable JSON, falls back to a plain-language answer
  // rather than silently fabricating a draft.
  private async generateDraft(
    provider: AIProvider,
    kind: 'draft_rfi' | 'draft_issue' | 'draft_snag',
    ctx: AssistantContext,
    question: string,
  ): Promise<GenerateOutcome> {
    const sourceIssue = ctx.currentResourceType === 'issue' && ctx.currentResourceId
      ? await this.tools.getIssueDetails(ctx, ctx.currentResourceId).catch(() => null)
      : null;
    const contextBlock = buildContextBlock(sourceIssue ? [sourceIssue] : []);

    const schema = kind === 'draft_rfi'
      ? '{"subject": string (max 500 chars), "question": string, "discipline": one of "structural"|"architectural"|"mechanical"|"electrical"|"plumbing"|"civil"|"other", "priority": one of "critical"|"high"|"medium"|"low"}'
      : kind === 'draft_issue'
      ? '{"title": string (max 500 chars), "description": string, "discipline": one of "MEP"|"ARC"|"STR"|"CIV"|"ELE"|"INFRA"|"LANDSCAPE"|"OTHER", "priority": one of "critical"|"high"|"medium"|"low"}'
      : '{"title": string (max 500 chars), "description": string, "trade": string, "priority": one of "critical"|"high"|"medium"|"low"}';

    const systemPrompt = `${AI_SYSTEM_PROMPT}\n\nThe user wants a draft. Respond with ONLY a single valid JSON object matching this exact shape, no other text, no markdown fences: ${schema}\n\nSource context:\n${contextBlock}`;

    const { text, inputTokens, outputTokens } = await provider.generateResponse({ systemPrompt, messages: [{ role: 'user', content: question }], maxTokens: 500 });

    try {
      const parsed = JSON.parse(text.trim().replace(/^```(json)?/i, '').replace(/```$/, '').trim());
      if (kind === 'draft_rfi') {
        const d = this.tools.createRfiDraft(parsed.subject, parsed.question, parsed.discipline, parsed.priority);
        return { answer: 'Here is a draft RFI. Review and edit it before submitting.', draft: { type: 'rfi', fields: d.data as Record<string, unknown> }, toolsUsed: ['createRfiDraft'], inputTokens, outputTokens };
      }
      if (kind === 'draft_issue') {
        const d = this.tools.createIssueDraft(parsed.title, parsed.description, parsed.discipline, parsed.priority);
        return { answer: 'Here is a draft issue. Review and edit it before submitting.', draft: { type: 'issue', fields: d.data as Record<string, unknown> }, toolsUsed: ['createIssueDraft'], inputTokens, outputTokens };
      }
      const d = this.tools.createSnagDraft(parsed.title, parsed.description, parsed.trade, parsed.priority);
      return { answer: 'Here is a draft snag item. Review and edit it before submitting.', draft: { type: 'snag', fields: d.data as Record<string, unknown> }, toolsUsed: ['createSnagDraft'], inputTokens, outputTokens };
    } catch {
      return { answer: `I couldn't put together a structured draft from that -- could you give me a bit more detail (what happened, and roughly which discipline it concerns)?`, toolsUsed: [], inputTokens, outputTokens };
    }
  }
}
