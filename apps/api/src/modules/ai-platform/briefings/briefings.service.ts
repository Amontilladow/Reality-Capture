import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { errorMessage } from '../../../common/exceptions/error-message';
import { AiClientService } from '../ai-service-client/ai-client.service';
import { CloudflareFirstProvider } from '../providers/cloudflare-first.provider';
import { ProviderFactory } from '../providers/provider.factory';
import { AiUsageService } from '../usage/ai-usage.service';
import { BRIEFING_PROMPTS, type BriefingKind } from './briefing-prompts';

// With the ai-service's own 30 s, both attempts fit in the browser's 60 s request timeout.
const CLOUDFLARE_TIMEOUT_MS = 25_000;

// Writes the report briefing, the risk briefing and the risk explanation. Cloudflare Workers AI first, inside
// the daily allowance it shares with the assistant and Mujax, then the ai-service with its own provider.
// ASSISTANT_AI_PROVIDER=platform keeps project data away from Cloudflare here as well.
// Rejects when neither answers; callers degrade to "unavailable".
@Injectable()
export class BriefingsService {
  private readonly logger = new Logger(BriefingsService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly providers: ProviderFactory,
    private readonly usage: AiUsageService,
    private readonly aiClient: AiClientService,
  ) {}

  async write(kind: BriefingKind, companyId: string, projectId: string, context: string): Promise<string> {
    const cloudflare = this.config.get<string>('ai.assistant.provider') === 'platform' ? null : this.providers.getCloudflareProvider();
    if (!cloudflare) return this.fromAiService(kind, companyId, projectId, context);

    const { system, instruction, maxTokens } = BRIEFING_PROMPTS[kind];
    const startedAt = Date.now();
    // Record titles are written by project members: they must not be able to close the <context> block.
    const safe = context.replace(/</g, '‹').replace(/>/g, '›');
    try {
      const provider = new CloudflareFirstProvider(cloudflare, this.usage, () => { throw new Error('The ai-service is the backup'); });
      const { text, neurons } = await provider.generateResponse({
        systemPrompt: system,
        messages: [{ role: 'user', content: `<context>\n${safe}\n</context>\n\n${instruction}` }],
        maxTokens,
        signal: AbortSignal.timeout(CLOUDFLARE_TIMEOUT_MS),
      });
      this.logWritten(kind, 'cloudflare', startedAt, neurons);
      return text;
    } catch (err) {
      this.logger.warn(`Cloudflare did not write the ${kind} briefing, trying the ai-service: ${errorMessage(err)}`);
      try {
        return await this.fromAiService(kind, companyId, projectId, context);
      } catch (backupErr) {
        this.logger.warn(`The ai-service did not write it either: ${errorMessage(backupErr)}`);
        throw err; // Cloudflare is the main provider, so its reason is the one to show
      }
    }
  }

  private async fromAiService(kind: BriefingKind, companyId: string, projectId: string, context: string): Promise<string> {
    const startedAt = Date.now();
    const { narrative } = kind === 'risk' ? await this.aiClient.generateRiskBriefing(companyId, projectId, context)
      : kind === 'riskExplanation' ? await this.aiClient.explainRisk(companyId, projectId, context)
        : await this.aiClient.generateReportsBriefing(companyId, projectId, context);
    this.logWritten(kind, 'ai-service', startedAt);
    return narrative;
  }

  // Never the text, the context or any id: the log only shows which provider answered and how long it took.
  private logWritten(kind: BriefingKind, provider: 'cloudflare' | 'ai-service', startedAt: number, neurons?: number): void {
    this.logger.log(`Briefing written: kind=${kind} provider=${provider} ms=${Date.now() - startedAt}${neurons === undefined ? '' : ` neurons=${neurons.toFixed(1)}`}`);
  }
}
