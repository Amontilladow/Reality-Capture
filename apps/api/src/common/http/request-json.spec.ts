import { HttpRequestError, requestJson } from './request-json';

describe('requestJson', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  it('posts JSON with the given headers and parses the reply', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    global.fetch = fetchMock;
    await expect(requestJson('http://svc/x', { body: { a: 1 }, headers: { 'X-Key': 'k' }, timeoutMs: 1000 })).resolves.toEqual({ ok: 1 });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"a":1}');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'X-Key': 'k' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('throws HttpRequestError with the status on a non-2xx reply', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response('nope', { status: 503 }));
    await expect(requestJson('http://svc/x', { timeoutMs: 1000 })).rejects.toMatchObject({ status: 503, name: 'HttpRequestError' });
    await expect(requestJson('http://svc/x', { timeoutMs: 1000 })).rejects.toBeInstanceOf(HttpRequestError);
  });

  it('returns undefined for an empty body', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await expect(requestJson('http://svc/x', { method: 'DELETE', timeoutMs: 1000 })).resolves.toBeUndefined();
  });
});
