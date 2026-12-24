import { isTransientAiError, withTransientRetry } from './transient-retry';
import { HttpRequestError } from '../../../common/http/request-json';

const httpError = (status: number) => new HttpRequestError(status, 'http://ai-service:8001/extract', '');

const noSleep = async () => undefined;

describe('isTransientAiError', () => {
  it.each([
    [new Error('connect ECONNREFUSED 10.12.196.14:8001')],
    [new Error('socket hang up')],
    [Object.assign(new Error('x'), { code: 'ECONNRESET' })],
    [httpError(503)],
    [httpError(502)],
    [Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })],
    [Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_SOCKET', message: 'other side closed' } })],
    [new Error('other side closed')],
    [Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })],
    [new Error('timeout of 60000ms exceeded')],
  ])('retries a connection-type failure: %s', (err) => expect(isTransientAiError(err)).toBe(true));

  it.each([
    [httpError(400)],
    [httpError(401)],
    [httpError(500)],
    [new Error('Cannot read properties of undefined')],
    ['nope'],
    [null],
  ])('does not retry a real answer or a bug: %s', (err) => expect(isTransientAiError(err)).toBe(false));
});

describe('withTransientRetry', () => {
  it('returns at once when the first call works', async () => {
    const fn = jest.fn().mockResolvedValue('ok');
    await expect(withTransientRetry(fn, { sleep: noSleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('keeps trying through a restart and then succeeds', async () => {
    const fn = jest.fn()
      .mockRejectedValueOnce(new Error('socket hang up'))
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.1:8001'))
      .mockResolvedValue('ok');
    const waits: number[] = [];
    await expect(withTransientRetry(fn, { delaysMs: [1, 2, 3], sleep: async (ms) => { waits.push(ms); } })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([1, 2]);
  });

  it('gives up after the last wait and throws the last error', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED x'));
    await expect(withTransientRetry(fn, { delaysMs: [1, 1], sleep: noSleep })).rejects.toThrow('ECONNREFUSED');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('never retries a non-transient failure', async () => {
    const fn = jest.fn().mockRejectedValue(Object.assign(new Error('bad'), { response: { status: 422 } }));
    await expect(withTransientRetry(fn, { sleep: noSleep })).rejects.toThrow('bad');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
