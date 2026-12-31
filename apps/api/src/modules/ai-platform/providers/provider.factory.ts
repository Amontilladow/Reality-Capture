import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GeminiProvider } from './gemini.provider';
import { AnthropicProvider } from './anthropic.provider';
import { OpenAICompatibleProvider } from './openai-compatible.provider';
import type { AIProvider } from './ai-provider.interface';
import type { ByoAiProvider } from '../../ai-connections/dto/connect-ai-provider.dto';
import { errorMessage } from '../../../common/exceptions/error-message';

// The ONLY place that decides which concrete AIProvider the rest of the
// app talks to. AI_PROVIDER=gemini|anthropic|openai forces that adapter;
// unset or 'auto' picks gemini if GEMINI_API_KEY is set, else anthropic if
// ANTHROPIC_API_KEY is set, else openai if OPENAI_API_KEY is set, else
// fails closed at startup rather than booting with a gateway that can
// never actually answer anything. This is RealityCapture's OWN provider
// (spec Mode A): a single, cached, app-wide instance.
//
// For Mode B (BYO AI), use buildFromCredentials() instead: a stateless
// constructor for a one-off provider instance from a user's own stored
// connection (modules/ai-connections), never cached, since different users
// can have different providers/credentials simultaneously.
//
// Switching RealityCapture's own provider later means
// either: (a) set AI_PROVIDER + the new key and redeploy; zero code
// changes for gemini/anthropic/openai, since adapters already exist; or
// (b) for a new vendor, write one new class implementing
// AIProvider and add one more branch to both resolve() and
// buildFromCredentials(). Nothing in AiService, the domain guard, the tool
// router, or the frontend changes either way.
@Injectable()
export class ProviderFactory implements OnModuleInit {
  private readonly logger = new Logger(ProviderFactory.name);
  private provider: AIProvider | null = null;
  private cloudflare: AIProvider | null = null;

  constructor(private readonly config: ConfigService) {}

  // Deliberately non-fatal: an unconfigured/misconfigured AI provider is a
  // real gap, but it shouldn't take the rest of the app down with it (every
  // other module (auth, projects, issues, RFIs, BIM, etc.) has nothing
  // to do with AI and would otherwise fail to boot too). getProvider()
  // below still fails closed, just lazily; the first AI request after a
  // bad config gets a clear error instead of the whole API never starting.
  onModuleInit() {
    try {
      this.provider = this.resolve();
      const info = this.provider.getModelInfo();
      this.logger.log(`AI provider active: ${info.provider} (${info.model})`);
    } catch (err) {
      this.logger.warn(
        `AI provider not available at startup -- AI requests will fail until this is fixed: ${errorMessage(err)}`,
      );
    }
  }

  getProvider(): AIProvider {
    if (!this.provider) this.provider = this.resolve();
    return this.provider;
  }

  // Cloudflare Workers AI, used by Mujax (modules/mujax) and the AI assistant (modules/ai) before getProvider().
  // Returns null until both CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are set.
  getCloudflareProvider(): AIProvider | null {
    if (this.cloudflare) return this.cloudflare;
    const accountId = this.config.get<string>('ai.cloudflare.accountId');
    const apiToken = this.config.get<string>('ai.cloudflare.apiToken');
    if (!accountId || !apiToken) return null;
    this.cloudflare = new OpenAICompatibleProvider(
      apiToken, this.config.get<string>('ai.cloudflare.model')!, 'cloudflare',
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1`,
      // Gemma and GLM "think" by default, which spends the whole output budget (and its Neurons) before any
      // answer is written: measured 400 tokens and no text, against 33 tokens and a full answer with it off.
      { chat_template_kwargs: { enable_thinking: false } },
    );
    return this.cloudflare;
  }

  // Builds a standalone provider instance from arbitrary credentials;
  // used for BYO AI (a user's own connection) and for validating a
  // connection before it's saved. Deliberately does not touch/replace
  // this.provider (RealityCapture's own, shared instance).
  buildFromCredentials(provider: ByoAiProvider, model: string, apiKey: string | undefined, baseUrl?: string): AIProvider {
    switch (provider) {
      // Gemini and Anthropic need a key (ConnectAiProviderDto requires one for every provider but Ollama). Without
      // this check an undefined key reached the SDK, and the Anthropic SDK then reads ANTHROPIC_API_KEY from the environment.
      case 'gemini':
        if (apiKey === undefined) throw new Error('A BYO Gemini connection has no API key.');
        return new GeminiProvider(apiKey, model);
      case 'anthropic':
        if (apiKey === undefined) throw new Error('A BYO Anthropic connection has no API key.');
        return new AnthropicProvider(apiKey, model);
      case 'openai': return new OpenAICompatibleProvider(apiKey, model, 'openai');
      case 'custom_openai_compatible': return new OpenAICompatibleProvider(apiKey, model, 'custom_openai_compatible', baseUrl);
      case 'ollama': return new OpenAICompatibleProvider(apiKey, model, 'ollama', baseUrl || 'http://localhost:11434/v1');
    }
  }

  private resolve(): AIProvider {
    const requested = this.config.get<string>('ai.provider') ?? 'auto';
    const geminiKey = this.config.get<string>('ai.gemini.apiKey');
    const anthropicKey = this.config.get<string>('ai.anthropic.apiKey');
    const openaiKey = this.config.get<string>('ai.openai.apiKey');

    if (requested === 'gemini') return this.buildGemini(geminiKey);
    if (requested === 'anthropic') return this.buildAnthropic(anthropicKey);
    if (requested === 'openai') return this.buildOpenAI(openaiKey);
    if (requested === 'custom_openai_compatible') return this.buildCustomOpenAICompatible();

    if (requested !== 'auto') {
      throw new Error(`Unknown AI_PROVIDER "${requested}" -- expected "gemini", "anthropic", "openai", "custom_openai_compatible", or "auto".`);
    }

    if (geminiKey) return this.buildGemini(geminiKey);
    if (anthropicKey) return this.buildAnthropic(anthropicKey);
    if (openaiKey) return this.buildOpenAI(openaiKey);
    throw new Error(
      'No AI provider configured -- set GEMINI_API_KEY, ANTHROPIC_API_KEY, or OPENAI_API_KEY (and optionally AI_PROVIDER to force one).',
    );
  }

  private buildGemini(apiKey: string | undefined): AIProvider {
    if (!apiKey) throw new Error('AI_PROVIDER=gemini but GEMINI_API_KEY is not set.');
    // Fallback models are RealityCapture's own operational safety net
    // (ai.config.ts), not applied to a user's BYO Gemini connection in
    // buildFromCredentials() below; a BYO user configured one specific
    // model and should get exactly that, or a clear failure, not a silent
    // switch to a model they didn't choose.
    const fallbackModels = this.config.get<string[]>('ai.gemini.fallbackModels') ?? [];
    return new GeminiProvider(apiKey, this.config.get<string>('ai.gemini.model')!, fallbackModels);
  }

  private buildAnthropic(apiKey: string | undefined): AIProvider {
    if (!apiKey) throw new Error('AI_PROVIDER=anthropic but ANTHROPIC_API_KEY is not set.');
    return new AnthropicProvider(apiKey, this.config.get<string>('ai.anthropic.model')!);
  }

  private buildOpenAI(apiKey: string | undefined): AIProvider {
    if (!apiKey) throw new Error('AI_PROVIDER=openai but OPENAI_API_KEY is not set.');
    return new OpenAICompatibleProvider(apiKey, this.config.get<string>('ai.openai.model')!, 'openai');
  }

  private buildCustomOpenAICompatible(): AIProvider {
    const apiKey = this.config.get<string>('ai.customOpenAICompatible.apiKey');
    const baseUrl = this.config.get<string>('ai.customOpenAICompatible.baseUrl');
    if (!apiKey) throw new Error('AI_PROVIDER=custom_openai_compatible but CUSTOM_OPENAI_API_KEY is not set.');
    if (!baseUrl) throw new Error('AI_PROVIDER=custom_openai_compatible but CUSTOM_OPENAI_BASE_URL is not set.');
    return new OpenAICompatibleProvider(
      apiKey, this.config.get<string>('ai.customOpenAICompatible.model')!, 'custom_openai_compatible', baseUrl,
    );
  }
}
