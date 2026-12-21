import { aiBriefingUnavailableReason, classifyAiProviderError, describeAiProviderError } from './provider-errors';

// User test 19 Dec 2026: the saved Anthropic key ran out of credit and every
// AI feature said only "temporarily unavailable".
describe('AI provider errors', () => {
  const anthropicCredit = new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}');

  it('recognises an empty credit balance from Anthropic, OpenAI and the ai-service', () => {
    expect(classifyAiProviderError(anthropicCredit)).toBe('credit_exhausted');
    expect(classifyAiProviderError(new Error('429 You exceeded your current quota, please check your plan and billing details.'))).toBe('credit_exhausted');
    expect(classifyAiProviderError({ message: 'Request failed with status code 502', response: { status: 502, data: { detail: 'Error code: 400 - credit balance is too low' } } })).toBe('credit_exhausted');
  });

  it('recognises a rejected key, a busy provider and anything else', () => {
    expect(classifyAiProviderError(new Error('401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}'))).toBe('key_rejected');
    expect(classifyAiProviderError(new Error('529 overloaded_error'))).toBe('rate_limited');
    expect(classifyAiProviderError(new Error('socket hang up'))).toBe('unavailable');
  });

  it('tells a person with their own key where to top it up, without raw JSON', () => {
    const info = describeAiProviderError(anthropicCredit, 'byo', 'anthropic');
    expect(info.code).toBe('AI_CREDIT_EXHAUSTED');
    expect(info.message).toContain('run out of credit');
    expect(info.message).toContain('console.anthropic.com');
    expect(info.message).not.toContain('{');
  });

  it('on the platform key, says an administrator tops it up', () => {
    const info = describeAiProviderError(anthropicCredit, 'realitycapture');
    expect(info.message).toContain('administrator');
    expect(aiBriefingUnavailableReason(anthropicCredit)).toContain('run out of API credit');
    expect(aiBriefingUnavailableReason(new Error('timeout'))).toBe('AI briefing is not available right now.');
    expect(aiBriefingUnavailableReason(new Error('timeout'), 'AI explanation')).toBe('AI explanation is not available right now.');
  });
});
