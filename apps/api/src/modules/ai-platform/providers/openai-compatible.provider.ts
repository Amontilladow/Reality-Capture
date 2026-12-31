import { Injectable, Logger } from '@nestjs/common';
import OpenAI from 'openai';
import type {
  AIProvider, GenerateResponseInput, GenerateResponseResult,
  ClassifyRequestResult, AIProviderModelInfo, ValidateConnectionResult,
  ToolDefinition, SelectToolsResult, StreamChunk,
} from './ai-provider.interface';
import { AI_MAX_RETRIES, AI_REQUEST_TIMEOUT_MS } from './ai-provider.interface';
import { errorMessage } from '../../../common/exceptions/error-message';

// Cloudflare Workers AI adds what a call cost, in Neurons, to the usual token counts.
const neuronsOf = (usage: object | null | undefined): { neurons?: number } => {
  const neurons = (usage as { neurons?: unknown } | null | undefined)?.neurons;
  return typeof neurons === 'number' ? { neurons } : {};
};

// One implementation backs three provider names (OpenAI itself, a
// self-hosted/enterprise "custom_openai_compatible" endpoint, and Ollama)
// because all three speak the same Chat Completions API shape; Ollama
// exposes an OpenAI-compatible /v1 endpoint, and "custom_openai_compatible"
// is that shape by definition. Only the base URL and whether an API key is
// required differ, both passed in by the caller (ProviderFactory for
// RealityCapture's own OpenAI config, or ai-connections for a user's BYO
// connection). This keeps CTO spec section 31/32's "self-hosted/enterprise
// endpoint" and "Ollama" future providers supported today, not
// just structurally possible.
@Injectable()
export class OpenAICompatibleProvider implements AIProvider {
  private readonly logger = new Logger(OpenAICompatibleProvider.name);
  private readonly client: OpenAI;

  constructor(
    apiKey: string | undefined,
    private readonly model: string,
    private readonly providerLabel: string,
    baseURL?: string,
    // Vendor-specific request fields for every question (e.g. switching a reasoning model's thinking off).
    private readonly extraBody: Record<string, unknown> = {},
  ) {
    // Ollama commonly needs no API key at all (local, unauthenticated);
    // the SDK requires a non-empty string, so this is a harmless placeholder
    // never actually checked by a local Ollama server.
    this.client = new OpenAI({
      apiKey: apiKey || 'not-required',
      baseURL,
      timeout: AI_REQUEST_TIMEOUT_MS,
      maxRetries: AI_MAX_RETRIES,
    });
  }

  async generateResponse({ systemPrompt, messages, maxTokens = 1024, signal }: GenerateResponseInput): Promise<GenerateResponseResult> {
    const response = await this.client.chat.completions.create({
      ...this.extraBody,
      model: this.model,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    }, { signal });
    return {
      text: response.choices[0]?.message?.content ?? '',
      inputTokens: response.usage?.prompt_tokens,
      outputTokens: response.usage?.completion_tokens,
      ...neuronsOf(response.usage),
    };
  }

  async *streamResponse({ systemPrompt, messages, maxTokens = 1024, signal }: GenerateResponseInput): AsyncIterable<StreamChunk> {
    const body = {
      ...this.extraBody,
      model: this.model,
      max_tokens: maxTokens,
      stream: true as const,
      messages: [
        { role: 'system' as const, content: systemPrompt },
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    };
    // stream_options.include_usage makes the server send a final chunk with
    // token usage. Some OpenAI-compatible gateways reject unknown options
    // with a 400, so on that specific failure retry once without it (usage
    // is then just not reported for this answer).
    let stream;
    try {
      stream = await this.client.chat.completions.create({ ...body, stream_options: { include_usage: true } }, { signal });
    } catch (err) {
      if (!(err instanceof OpenAI.APIError) || err.status !== 400) throw err;
      this.logger.warn(`${this.providerLabel} rejected stream_options; streaming without usage reporting`);
      stream = await this.client.chat.completions.create(body, { signal });
    }
    let usage: { prompt_tokens?: number; completion_tokens?: number } | undefined;
    for await (const chunk of stream) {
      const text = chunk.choices[0]?.delta?.content;
      if (text) yield { type: 'text', text };
      if (chunk.usage) usage = chunk.usage;
    }
    yield { type: 'usage', inputTokens: usage?.prompt_tokens, outputTokens: usage?.completion_tokens, ...neuronsOf(usage) };
  }

  async classifyRequest(question: string): Promise<ClassifyRequestResult> {
    try {
      const response = await this.client.chat.completions.create({
        ...this.extraBody,
        model: this.model,
        max_tokens: 10,
        messages: [{
          role: 'user',
          content: `Answer with exactly one word, ALLOW or BLOCK: is this question about a construction/engineering project management platform's own data (projects, RFIs, NCRs, issues, snagging, drawings, submittals, transmittals, inspections, risk, progress, documents, reports)? Question: "${question}"`,
        }],
      });
      const answer = (response.choices[0]?.message?.content ?? '').trim().toUpperCase();
      return { inDomain: answer.startsWith('ALLOW'), ...neuronsOf(response.usage) };
    } catch (err) {
      this.logger.warn(`classifyRequest failed, defaulting to blocked: ${errorMessage(err)}`);
      return { inDomain: false, reason: 'classification_unavailable' };
    }
  }

  // Ollama in particular may be running a model with no tool-calling
  // support at all; that surfaces as a plain API error from the SDK,
  // caught below like any other failure and reported as `failed: true` so
  // AiService falls back to its own keyword router rather than silently
  // answering with no project data.
  async selectTools(question: string, tools: ToolDefinition[]): Promise<SelectToolsResult> {
    try {
      const response = await this.client.chat.completions.create({
        ...this.extraBody,
        model: this.model,
        max_tokens: 1024,
        tools: tools.map((t) => ({
          type: 'function' as const,
          function: { name: t.name, description: t.description, parameters: { type: 'object', properties: {} } },
        })),
        messages: [{
          role: 'user',
          content: `Decide which of the available tools are needed to answer this question about THIS construction project. Call every tool that could help, even if you are not fully sure -- it is fine to call one that turns out not to be needed. If none apply, do not call any tool. Question: "${question}"`,
        }],
      });
      const calls = response.choices[0]?.message?.tool_calls ?? [];
      return { toolCalls: calls.filter((c) => c.type === 'function').map((c) => ({ name: c.function.name })), ...neuronsOf(response.usage) };
    } catch (err) {
      this.logger.warn(`selectTools failed: ${errorMessage(err)}`);
      return { toolCalls: [], failed: true };
    }
  }

  getModelInfo(): AIProviderModelInfo {
    return { provider: this.providerLabel, model: this.model };
  }

  async validateConnection(): Promise<ValidateConnectionResult> {
    try {
      await this.client.chat.completions.create({ model: this.model, max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }
  }
}
