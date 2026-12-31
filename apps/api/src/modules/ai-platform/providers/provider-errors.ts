// Turns a failed AI provider call into something a person can act on.
//
// Raised by the 19 Dec 2026 user test: the saved Anthropic key had run out
// of credit, every AI feature said only "temporarily unavailable", and
// Settings > AI provider kept showing "Connected" with the raw JSON error
// printed twice. The provider SDKs and the ai-service all surface the same
// handful of causes in their error text, so one classifier serves the
// assistant, the report and risk briefings, and the settings test.

export type AiProviderErrorKind = 'credit_exhausted' | 'key_rejected' | 'rate_limited' | 'unavailable';

export type AiMode = 'byo' | 'realitycapture';

export interface AiProviderErrorInfo {
  kind: AiProviderErrorKind;
  code: 'AI_CREDIT_EXHAUSTED' | 'AI_KEY_REJECTED' | 'AI_RATE_LIMITED' | 'AI_UNAVAILABLE';
  message: string;
}

const CREDIT_PATTERNS = [
  /credit balance is too low/i,
  /insufficient[_ ]quota/i,
  /exceeded your current quota/i,
  /billing (?:details|hard limit)/i,
  /payment required/i,
  /purchase credits/i,
];
const KEY_PATTERNS = [
  /invalid x-api-key/i,
  /invalid api[_ -]?key/i,
  /incorrect api key/i,
  /authentication_error/i,
  /api key not valid/i,
  /permission_denied/i,
];
const RATE_PATTERNS = [/rate[_ ]limit/i, /overloaded/i, /too many requests/i, /resource_exhausted/i];

// Collects every piece of text an error carries: its message, an HTTP
// HTTP error's response body (HttpRequestError.body, or an SDK error's
// response/error fields: a string, a JSON object or a nested
// { error: { message } }), and its status code.
export function aiErrorText(err: unknown): string {
  const parts: string[] = [];
  const visit = (value: unknown, depth: number) => {
    if (value == null || depth > 4) return;
    if (typeof value === 'string') { parts.push(value); return; }
    if (typeof value === 'number') { parts.push(String(value)); return; }
    if (typeof value === 'object') {
      for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
        if (['message', 'error', 'detail', 'type', 'data', 'status', 'body', 'response'].includes(key)) visit(inner, depth + 1);
      }
    }
  };
  if (err instanceof Error) parts.push(err.message);
  visit(err, 0);
  return parts.join(' ');
}

export function classifyAiProviderError(err: unknown): AiProviderErrorKind {
  const text = aiErrorText(err);
  if (CREDIT_PATTERNS.some((p) => p.test(text))) return 'credit_exhausted';
  if (KEY_PATTERNS.some((p) => p.test(text))) return 'key_rejected';
  if (RATE_PATTERNS.some((p) => p.test(text))) return 'rate_limited';
  return 'unavailable';
}

// Where each provider's own credit page lives, for the "top it up" line.
const TOP_UP_PLACE: Record<string, string> = {
  anthropic: 'the Anthropic Console (console.anthropic.com > Settings > Billing)',
  openai: 'the OpenAI platform (platform.openai.com > Settings > Billing)',
  gemini: 'Google AI Studio (aistudio.google.com, billing for your API key)',
};

export function describeAiProviderError(err: unknown, mode: AiMode, provider?: string): AiProviderErrorInfo {
  const kind = classifyAiProviderError(err);
  const place = (provider && TOP_UP_PLACE[provider]) ?? "your AI provider's billing page";
  switch (kind) {
    case 'credit_exhausted':
      return {
        kind,
        code: 'AI_CREDIT_EXHAUSTED',
        message: mode === 'byo'
          ? `Your AI provider account has run out of credit. Top it up in ${place}, or disconnect it in Settings > AI provider to use M4OS AI instead.`
          : 'M4OS AI has run out of API credit, so AI answers are paused. A company administrator can top it up; everything else in M4OS keeps working.',
      };
    case 'key_rejected':
      return {
        kind,
        code: 'AI_KEY_REJECTED',
        message: mode === 'byo'
          ? 'Your AI provider rejected the saved API key. Enter a new key in Settings > AI provider.'
          : 'M4OS AI could not sign in to its AI provider, so AI answers are paused. Ask a company administrator to check the platform AI key.',
      };
    case 'rate_limited':
      return {
        kind,
        code: 'AI_RATE_LIMITED',
        message: 'The AI provider is busy right now. Please try again in a minute.',
      };
    default:
      return {
        kind,
        code: 'AI_UNAVAILABLE',
        message: 'The AI assistant is temporarily unavailable. Please try again shortly.',
      };
  }
}

// The "unavailable" reason shown on the Reports and Risk pages when their
// briefing could not be written. Those calls always run on the
// platform key, so a credit or key problem is the company's to fix.
export function aiBriefingUnavailableReason(err: unknown, what = 'AI briefing'): string {
  // AiAllowanceUsedError, matched by text because its file imports this one.
  if (/daily free Cloudflare AI allowance/i.test(aiErrorText(err))) {
    return `${what} has used today's free AI allowance. It starts again at 00:00 UTC (4:00 am in the UAE).`;
  }
  const kind = classifyAiProviderError(err);
  if (kind === 'credit_exhausted' || kind === 'key_rejected') {
    return describeAiProviderError(err, 'realitycapture').message;
  }
  if (kind === 'rate_limited') return `${what} is busy right now. Please try again in a minute.`;
  return `${what} is not available right now.`;
}
