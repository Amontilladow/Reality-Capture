import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const preview = vi.hoisted(() => ({ fail: false, init: vi.fn() }));
vi.mock('pptx-preview', () => ({
  init: (...args: unknown[]) => {
    preview.init(...args);
    return {
      slideCount: 4,
      preview: async () => { if (preview.fail) throw new Error('Corrupt deck'); },
    };
  },
}));

const posted: unknown[] = [];

beforeAll(async () => {
  document.body.innerHTML = '<div id="root">old</div>';
  vi.spyOn(window.parent, 'postMessage').mockImplementation((msg: unknown) => { posted.push(msg); });
  await import('./pptx-frame');
});

beforeEach(() => { posted.length = 0; preview.fail = false; preview.init.mockClear(); });

async function send(data: unknown, source: MessageEventSource | null = window.parent) {
  window.dispatchEvent(new MessageEvent('message', { data, source }));
  await new Promise((r) => setTimeout(r, 0));
}

describe('pptx-frame', () => {
  it('announces it is ready on load', () => {
    expect(window.parent.postMessage).toHaveBeenCalledWith({ source: 'eos-pptx', type: 'ready' }, '*');
  });

  it('renders a deck sent by the parent and reports the slide count', async () => {
    await send({ type: 'render', data: new ArrayBuffer(8) });
    expect(document.getElementById('root')!.innerHTML).toBe('');
    expect(preview.init).toHaveBeenCalledWith(document.getElementById('root'), expect.objectContaining({ mode: 'list' }));
    expect(posted).toEqual([{ source: 'eos-pptx', type: 'done', slides: 4 }]);
  });

  it('reports render errors', async () => {
    preview.fail = true;
    await send({ type: 'render', data: new ArrayBuffer(8) });
    expect(posted).toEqual([{ source: 'eos-pptx', type: 'error', message: 'Corrupt deck' }]);
  });

  it('ignores messages from other windows or of other types', async () => {
    await send({ type: 'render', data: new ArrayBuffer(8) }, null);
    await send({ type: 'other' });
    expect(preview.init).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
  });
});
