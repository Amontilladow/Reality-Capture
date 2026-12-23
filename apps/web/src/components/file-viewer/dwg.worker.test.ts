import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const conv = vi.hoisted(() => ({ convertDwgToDxfText: vi.fn() }));
vi.mock('dwg-to-dxf', () => conv);
vi.mock('./dxfModelSpace', () => ({ keepModelSpaceOnly: (t: string) => `MS(${t})` }));

const posted: Array<{ msg: { ok: boolean; dxf?: ArrayBuffer; error?: string }; transfer?: unknown[] }> = [];

beforeAll(async () => {
  vi.spyOn(self, 'postMessage').mockImplementation(((msg: never, transfer?: unknown[]) => { posted.push({ msg, transfer }); }) as never);
  await import('./dwg.worker');
});
beforeEach(() => { posted.length = 0; conv.convertDwgToDxfText.mockReset(); });

async function send(data: ArrayBuffer) {
  await (self.onmessage as (e: MessageEvent<ArrayBuffer>) => Promise<void>)({ data } as MessageEvent<ArrayBuffer>);
}

describe('dwg.worker', () => {
  it('converts DWG bytes to model-space DXF and transfers the result', async () => {
    conv.convertDwgToDxfText.mockResolvedValue('0\nSECTION');
    await send(new Uint8Array([1, 2]).buffer);
    expect(conv.convertDwgToDxfText).toHaveBeenCalledWith(new Uint8Array([1, 2]));
    const [{ msg, transfer }] = posted;
    expect(msg.ok).toBe(true);
    expect(new TextDecoder().decode(msg.dxf)).toBe('MS(0\nSECTION)');
    expect(transfer).toEqual([msg.dxf]);
  });

  it('reports conversion failures', async () => {
    conv.convertDwgToDxfText.mockRejectedValue(new Error('unsupported version AC1009'));
    await send(new ArrayBuffer(1));
    expect(posted[0].msg).toEqual({ ok: false, error: 'unsupported version AC1009' });
    conv.convertDwgToDxfText.mockRejectedValue('boom');
    await send(new ArrayBuffer(1));
    expect(posted[1].msg).toEqual({ ok: false, error: 'boom' });
  });
});
