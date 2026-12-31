import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import type { AIProvider, StreamChunk } from './ai-provider.interface';
import { AiAllowanceUsedError, ALLOWANCE_USED, CloudflareFirstProvider } from './cloudflare-first.provider';
import { OpenAICompatibleProvider } from './openai-compatible.provider';

const input = { systemPrompt: 's'.repeat(3000), messages: [{ role: 'user' as const, content: 'q' }], maxTokens: 2048 };

function fake(name: string, over: Partial<Record<keyof AIProvider, unknown>> = {}) {
  return {
    generateResponse: jest.fn().mockResolvedValue({ text: `${name} answer`, neurons: 50.2 }),
    streamResponse: jest.fn().mockImplementation(async function* () {
      yield { type: 'text', text: `${name} answer` };
      yield { type: 'usage', inputTokens: 1, outputTokens: 1, neurons: 50.2 };
    }),
    classifyRequest: jest.fn().mockResolvedValue({ inDomain: true, neurons: 1 }),
    selectTools: jest.fn().mockResolvedValue({ toolCalls: [{ name: 'getOpenRfis' }], neurons: 5 }),
    getModelInfo: () => ({ provider: name, model: 'm' }),
    ...over,
  } as unknown as jest.Mocked<AIProvider>;
}

function make(opts: { cloudflare?: AIProvider; platform?: AIProvider | null; reserve?: unknown } = {}) {
  const usage = {
    reserveNeurons: jest.fn().mockImplementation(async () => {
      if (opts.reserve instanceof Error) throw opts.reserve;
      return opts.reserve ?? { key: 'k' };
    }),
    settleNeurons: jest.fn().mockResolvedValue(undefined),
    markNeuronsExhausted: jest.fn().mockResolvedValue(undefined),
  };
  const cloudflare = opts.cloudflare ?? fake('cloudflare');
  const provider = new CloudflareFirstProvider(cloudflare, usage, () => {
    if (!opts.platform) throw new Error('No AI provider configured');
    return opts.platform;
  });
  return { provider, usage, cloudflare };
}

async function read(stream: AsyncIterable<StreamChunk>) {
  let text = '';
  for await (const c of stream) if (c.type === 'text') text += c.text;
  return text;
}

const refused = { refused: 'neuron_limit' };
const apiError = (status: number, message: string) => Object.assign(new Error(message), { status });

describe('CloudflareFirstProvider', () => {
  it('answers from Cloudflare and replaces the reservation with the real figure', async () => {
    const platform = fake('anthropic');
    const { provider, usage } = make({ platform });
    await expect(provider.generateResponse(input)).resolves.toMatchObject({ text: 'cloudflare answer' });
    const [mujaxUser, amount] = usage.reserveNeurons.mock.calls[0];
    expect(mujaxUser).toBeNull(); // not counted against anyone's Mujax limit
    expect(amount).toBeGreaterThan(60); // a long answer needs more than a Mujax one
    expect(usage.settleNeurons).toHaveBeenCalledWith('k', 50.2, amount);
    expect(platform.generateResponse).not.toHaveBeenCalled();
    expect(provider.getModelInfo().provider).toBe('cloudflare');
  });

  it.each([
    ['the allowance is used up', { reserve: refused }],
    ['the counter is unreachable', { reserve: new Error('redis down') }],
    ['Cloudflare fails', { cloudflare: fake('cloudflare', {
      generateResponse: jest.fn().mockRejectedValue(new Error('timeout')),
      streamResponse: jest.fn().mockImplementation(async function* () { throw new Error('timeout'); }),
    }) }],
    ['Cloudflare returns nothing', { cloudflare: fake('cloudflare', {
      generateResponse: jest.fn().mockResolvedValue({ text: ' ' }),
      streamResponse: jest.fn().mockImplementation(async function* () { yield { type: 'usage' }; }),
    }) }],
  ])('uses the platform provider when %s', async (_name, opts) => {
    const { provider } = make({ ...opts, platform: fake('anthropic') });
    await expect(provider.generateResponse(input)).resolves.toMatchObject({ text: 'anthropic answer' });
    await expect(read(provider.streamResponse(input))).resolves.toBe('anthropic answer');
    expect(provider.getModelInfo().provider).toBe('anthropic');
  });

  it('says the allowance is used up when nothing else can answer', async () => {
    const { provider, cloudflare } = make({ reserve: refused });
    await expect(provider.generateResponse(input)).rejects.toBeInstanceOf(AiAllowanceUsedError);
    await expect(read(provider.streamResponse(input))).rejects.toBeInstanceOf(AiAllowanceUsedError);
    await expect(provider.classifyRequest('q')).resolves.toEqual({ inDomain: false, reason: ALLOWANCE_USED });
    await expect(provider.selectTools('q', [])).resolves.toEqual({ toolCalls: [], failed: true });
    expect(cloudflare.generateResponse).not.toHaveBeenCalled();
  });

  it('pauses Cloudflare for the day on error 3036, and gives the reservation back on a refused call', async () => {
    const used = make({ cloudflare: fake('cloudflare', { generateResponse: jest.fn().mockRejectedValue(apiError(429, '3036: daily free allocation')) }) });
    await expect(used.provider.generateResponse(input)).rejects.toBeInstanceOf(AiAllowanceUsedError);
    expect(used.usage.markNeuronsExhausted).toHaveBeenCalledWith('k');

    const rejected = make({ cloudflare: fake('cloudflare', { generateResponse: jest.fn().mockRejectedValue(apiError(401, 'bad token')) }) });
    await expect(rejected.provider.generateResponse(input)).rejects.toThrow('bad token');
    expect(rejected.usage.settleNeurons).toHaveBeenCalledWith('k', 0, expect.any(Number));
  });

  it('never starts a second answer once text is on the screen, or after the person left', async () => {
    const platform = fake('anthropic');
    const broken = make({ platform, cloudflare: fake('cloudflare', {
      streamResponse: jest.fn().mockImplementation(async function* () { yield { type: 'text', text: 'Half' }; throw new Error('dropped'); }),
    }) });
    await expect(read(broken.provider.streamResponse(input))).rejects.toThrow('dropped');
    const left = make({ platform, cloudflare: fake('cloudflare', { generateResponse: jest.fn().mockRejectedValue(new Error('aborted')) }) });
    await expect(left.provider.generateResponse({ ...input, signal: AbortSignal.abort() })).rejects.toThrow('aborted');
    expect(platform.streamResponse).not.toHaveBeenCalled();
    expect(platform.generateResponse).not.toHaveBeenCalled();
  });

  // Shapes copied from real Workers AI replies: thinking must be off on every call (with it on, the topic check
  // returned no text and the question was refused), and in a stream only the last usage figure is the total.
  it('over HTTP: thinking off everywhere, and Neurons read from every kind of reply', async () => {
    const bodies: Record<string, unknown>[] = [];
    const server: Server = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => { raw += d; }).on('end', () => {
        const body = JSON.parse(raw); bodies.push(body);
        if (body.stream) {
          res.setHeader('Content-Type', 'text/event-stream');
          for (const c of [
            { choices: [{ index: 0, delta: { content: 'Two RFIs.' } }], usage: { prompt_tokens: 49, completion_tokens: 1, neurons: 0.47 } },
            { choices: [{ index: 0, delta: {} }], usage: { prompt_tokens: 49, completion_tokens: 7, neurons: 0.64 } },
          ]) res.write(`data: ${JSON.stringify(c)}\n\n`);
          res.end('data: [DONE]\n\n');
          return;
        }
        res.setHeader('Content-Type', 'application/json');
        const message = body.tools
          ? { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'getOpenRfis', arguments: '{}' } }] }
          : { role: 'assistant', content: 'ALLOW' };
        res.end(JSON.stringify({ choices: [{ index: 0, message }], usage: { prompt_tokens: 5, completion_tokens: 2, neurons: 2.3 } }));
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const real = new OpenAICompatibleProvider('t', 'm', 'cloudflare', `http://127.0.0.1:${(server.address() as AddressInfo).port}`, { chat_template_kwargs: { enable_thinking: false } });
      const { provider, usage } = make({ cloudflare: real });
      await expect(provider.classifyRequest('q')).resolves.toMatchObject({ inDomain: true });
      await expect(provider.selectTools('q', [{ name: 'getOpenRfis', description: 'd' }])).resolves.toMatchObject({ toolCalls: [{ name: 'getOpenRfis' }] });
      await expect(read(provider.streamResponse(input))).resolves.toBe('Two RFIs.');
      expect(bodies).toHaveLength(3);
      for (const b of bodies) expect(b.chat_template_kwargs).toEqual({ enable_thinking: false });
      expect(usage.settleNeurons.mock.calls.map((c) => c[1])).toEqual([2.3, 2.3, 0.64]);
    } finally { await new Promise((done) => server.close(done)); }
  });
});
