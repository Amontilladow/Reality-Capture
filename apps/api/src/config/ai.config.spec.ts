import aiConfig from './ai.config';

describe('ai config', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  const clear = () => {
    for (const k of Object.keys(process.env)) {
      if (k.startsWith('AI_') || k.startsWith('GEMINI_') || k.startsWith('ANTHROPIC_') || k.startsWith('OPENAI_') || k.startsWith('CUSTOM_OPENAI_')) delete process.env[k];
    }
  };

  it('is registered under the "ai" key', () => {
    expect((aiConfig as unknown as { KEY: string }).KEY).toBe('CONFIGURATION(ai)');
  });

  it('uses the documented defaults when no env is set', () => {
    clear();
    const c = aiConfig();
    expect(c.provider).toBe('auto');
    expect(c.gemini).toEqual({ apiKey: '', model: 'gemini-3.5-flash-lite', fallbackModels: ['gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3.7-flash'] });
    expect(c.anthropic.model).toBe('claude-haiku-5-5');
    expect(c.openai.model).toBe('gpt-4o');
    expect(c.customOpenAICompatible).toEqual({ baseUrl: '', apiKey: '', model: 'gpt-4o' });
    expect(c.maxConversationTurns).toBe(6);
    expect(c.maxQuestionLength).toBe(2000);
  });

  it('gives managers, site roles and the default bucket their own limits', () => {
    clear();
    const { roleLimits } = aiConfig();
    expect(roleLimits.super_admin).toEqual({ dailyLimit: 100, perMinuteLimit: 20 });
    expect(roleLimits.project_manager).toEqual({ dailyLimit: 30, perMinuteLimit: 10 });
    expect(roleLimits.project_engineer).toEqual({ dailyLimit: 20, perMinuteLimit: 5 });
    expect(roleLimits.default).toEqual({ dailyLimit: 20, perMinuteLimit: 5 });
    for (const v of Object.values(roleLimits)) {
      expect(v.dailyLimit).toBeGreaterThan(0);
      expect(v.perMinuteLimit).toBeGreaterThan(0);
    }
  });

  it('reads provider, model, fallback list and numeric overrides from env', () => {
    clear();
    process.env.AI_PROVIDER = 'anthropic';
    process.env.GEMINI_MODEL = 'g-x';
    process.env.GEMINI_FALLBACK_MODELS = ' a , ,b ';
    process.env.ANTHROPIC_API_KEY = 'k';
    process.env.CUSTOM_OPENAI_BASE_URL = 'https://gw';
    process.env.AI_MAX_CONVERSATION_TURNS = '12';
    process.env.AI_MAX_QUESTION_LENGTH = '500';
    const c = aiConfig();
    expect(c.provider).toBe('anthropic');
    expect(c.gemini.model).toBe('g-x');
    expect(c.gemini.fallbackModels).toEqual(['a', 'b']);
    expect(c.anthropic.apiKey).toBe('k');
    expect(c.customOpenAICompatible.baseUrl).toBe('https://gw');
    expect(c.maxConversationTurns).toBe(12);
    expect(c.maxQuestionLength).toBe(500);
  });

  it('an empty fallback env disables fallback entirely', () => {
    clear();
    process.env.GEMINI_FALLBACK_MODELS = '';
    expect(aiConfig().gemini.fallbackModels).toEqual([]);
  });

  it('parses "daily,perMinute" role overrides and falls back per part when a part is not a number', () => {
    clear();
    process.env.AI_LIMIT_CONSULTANT = '50, 15';
    process.env.AI_LIMIT_SUPER_ADMIN = 'abc,7';
    process.env.AI_LIMIT_PROJECT_MANAGER = '44';
    process.env.AI_LIMIT_DEFAULT = '';
    const { roleLimits } = aiConfig();
    expect(roleLimits.consultant).toEqual({ dailyLimit: 50, perMinuteLimit: 15 });
    expect(roleLimits.super_admin).toEqual({ dailyLimit: 100, perMinuteLimit: 7 });
    expect(roleLimits.project_manager).toEqual({ dailyLimit: 44, perMinuteLimit: 10 });
    expect(roleLimits.default).toEqual({ dailyLimit: 20, perMinuteLimit: 5 });
  });
});
