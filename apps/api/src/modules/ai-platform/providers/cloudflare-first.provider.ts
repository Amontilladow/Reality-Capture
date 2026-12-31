import { Logger } from '@nestjs/common';
import { errorMessage } from '../../../common/exceptions/error-message';
import type { AiUsageService } from '../usage/ai-usage.service';
import type {
  AIProvider, AIProviderModelInfo, ClassifyRequestResult, GenerateResponseInput, GenerateResponseResult,
  SelectToolsResult, StreamChunk, ToolDefinition, ValidateConnectionResult,
} from './ai-provider.interface';
import { aiErrorText } from './provider-errors';

// Today's free Cloudflare allowance is used up and there is no other platform provider to answer.
export class AiAllowanceUsedError extends Error {
  constructor() { super('The daily free Cloudflare AI allowance is used up'); }
}

export const ALLOWANCE_USED = 'allowance_used';

type Reservation = { key: string; amount: number };

// Neurons per token of the default model, input and output. Only used to reserve before a call;
// afterwards the figure Cloudflare reports replaces the reservation.
const NEURONS_PER_INPUT_TOKEN = 0.0091;
const NEURONS_PER_OUTPUT_TOKEN = 0.0273;
const estimateNeurons = (inputChars: number, maxOutputTokens: number) =>
  Math.ceil((inputChars / 3) * NEURONS_PER_INPUT_TOKEN + maxOutputTokens * NEURONS_PER_OUTPUT_TOKEN);

// The AI assistant's provider when Cloudflare is set up: Cloudflare first, inside the daily allowance it
// shares with Mujax, then the AI_PROVIDER provider when that one is configured. Built per question, so
// getModelInfo() names the provider that answered it.
export class CloudflareFirstProvider implements AIProvider {
  private readonly logger = new Logger(CloudflareFirstProvider.name);
  private active: AIProvider;

  constructor(
    private readonly cloudflare: AIProvider,
    private readonly usage: Pick<AiUsageService, 'reserveNeurons' | 'settleNeurons' | 'markNeuronsExhausted'>,
    private readonly getPlatform: () => AIProvider,
  ) {
    this.active = cloudflare;
  }

  async generateResponse(input: GenerateResponseInput): Promise<GenerateResponseResult> {
    let failure: unknown;
    const reservation = await this.reserve(this.estimate(input));
    if (reservation) {
      try {
        const result = await this.cloudflare.generateResponse(input);
        await this.settle(reservation, result.neurons);
        if (result.text.trim()) { this.active = this.cloudflare; return result; }
        failure = new Error('Cloudflare returned an empty answer');
      } catch (err) {
        await this.settleFailure(reservation, err);
        failure = err;
      }
    }
    return this.fallback(failure, input.signal).generateResponse(input);
  }

  async *streamResponse(input: GenerateResponseInput): AsyncIterable<StreamChunk> {
    let failure: unknown;
    const reservation = await this.reserve(this.estimate(input));
    if (reservation) {
      let started = false;
      let usage: Extract<StreamChunk, { type: 'usage' }> | undefined;
      try {
        for await (const chunk of this.cloudflare.streamResponse(input)) {
          if (chunk.type === 'usage') { usage = chunk; continue; }
          started ||= chunk.text.trim() !== '';
          this.active = this.cloudflare;
          yield chunk;
        }
        await this.settle(reservation, usage?.neurons);
        if (started) { if (usage) yield usage; return; }
        failure = new Error('Cloudflare returned an empty answer');
      } catch (err) {
        await this.settleFailure(reservation, err);
        // Part of the answer is already on the screen, so a second provider cannot start over.
        if (started) throw err;
        failure = err;
      }
    }
    yield* this.fallback(failure, input.signal).streamResponse(input);
  }

  async classifyRequest(question: string): Promise<ClassifyRequestResult> {
    const reservation = await this.reserve(estimateNeurons(question.length + 1000, 10));
    if (reservation) {
      const result = await this.cloudflare.classifyRequest(question);
      await this.settle(reservation, result.neurons);
      if (result.reason !== 'classification_unavailable') return result;
    }
    const platform = this.platformOrNull();
    if (platform) return platform.classifyRequest(question);
    return { inDomain: false, reason: reservation ? 'classification_unavailable' : ALLOWANCE_USED };
  }

  async selectTools(question: string, tools: ToolDefinition[]): Promise<SelectToolsResult> {
    const chars = question.length + 1000 + tools.reduce((n, t) => n + t.name.length + t.description.length + 100, 0);
    const reservation = await this.reserve(estimateNeurons(chars, 200));
    if (reservation) {
      const result = await this.cloudflare.selectTools(question, tools);
      await this.settle(reservation, result.neurons);
      if (!result.failed) return result;
    }
    return (await this.platformOrNull()?.selectTools(question, tools)) ?? { toolCalls: [], failed: true };
  }

  getModelInfo(): AIProviderModelInfo { return this.active.getModelInfo(); }

  validateConnection(): Promise<ValidateConnectionResult> { return this.cloudflare.validateConnection(); }

  private estimate({ systemPrompt, messages, maxTokens = 1024 }: GenerateResponseInput): number {
    return estimateNeurons(systemPrompt.length + messages.reduce((n, m) => n + m.content.length, 0), maxTokens);
  }

  // null: the allowance is used up, or it cannot be checked, so Cloudflare must not be called.
  private async reserve(amount: number): Promise<Reservation | null> {
    try {
      const reserved = await this.usage.reserveNeurons(null, amount);
      return 'refused' in reserved ? null : { key: reserved.key, amount };
    } catch (err) {
      this.logger.warn(`Neuron counter unavailable, skipping Cloudflare: ${errorMessage(err)}`);
      return null;
    }
  }

  // No figure reported: the reservation stays as the estimate.
  private async settle({ key, amount }: Reservation, neurons: number | undefined): Promise<void> {
    if (neurons !== undefined) await this.usage.settleNeurons(key, neurons, amount);
  }

  private async settleFailure({ key, amount }: Reservation, err: unknown): Promise<void> {
    if (/\b3036\b|daily free allocation/i.test(aiErrorText(err))) await this.usage.markNeuronsExhausted(key);
    // Refused by Cloudflare, so nothing was used. A timeout may have been billed: the reservation stays.
    else if (typeof (err as { status?: unknown } | null)?.status === 'number') await this.usage.settleNeurons(key, 0, amount);
  }

  private platformOrNull(): AIProvider | null {
    try { return this.getPlatform(); } catch { return null; }
  }

  // failure: why Cloudflare did not answer; undefined when it was not asked.
  private fallback(failure: unknown, signal?: AbortSignal): AIProvider {
    if (signal?.aborted) throw failure ?? new Error('The question was cancelled');
    const platform = this.platformOrNull();
    if (failure !== undefined) this.logger.warn(`Assistant: Cloudflare failed: ${errorMessage(failure)}`);
    if (!platform) {
      const allowanceUsed = failure === undefined || /\b3036\b|daily free allocation/i.test(aiErrorText(failure));
      throw allowanceUsed ? new AiAllowanceUsedError() : failure;
    }
    this.active = platform;
    return platform;
  }
}
