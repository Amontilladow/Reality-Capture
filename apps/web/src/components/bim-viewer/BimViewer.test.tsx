/* eslint-disable @typescript-eslint/no-explicit-any -- a hand-rolled stand-in for @thatopen/components; typing every fake would add nothing */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRef } from 'react';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';

// A hand-rolled stand-in for @thatopen/components: just enough surface for
// BimViewer's own wiring (world setup, fragments loading, highlight, raycast)
// so the component's logic can run in jsdom without WebGL.
const h = vi.hoisted(() => {
  const state: Record<string, any> = {};
  function reset() {
    const controls = {
      dollyToCursor: true, infinityDolly: true, maxDistance: 300,
      fitToBox: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), setLookAt: vi.fn(),
      getPosition: (v: any) => v.set(1, 2, 3),
      getTarget: (v: any) => v.set(4, 5, 6),
    };
    const box = {
      isEmpty: () => state.boxEmpty,
      getSize: (v: any) => v.set(30, 40, 0),
    };
    const model = { object: { name: 'model' }, box, useCamera: vi.fn() };
    const fragments = {
      init: vi.fn(async () => {}),
      core: { load: vi.fn(async () => model), update: vi.fn(async () => {}) },
      list: new Map([['main', model]]),
      highlight: vi.fn(async () => {}),
      resetHighlight: vi.fn(async () => {}),
      guidsToModelIdMap: vi.fn(async (guids: string[]) => (guids.includes('missing') ? {} : { main: new Set([guids.length]) })),
      modelIdMapToGuids: vi.fn(async () => ['guid-hit']),
      raycast: vi.fn(async () => null as any),
    };
    Object.assign(state, {
      boxEmpty: false, controls, model, fragments,
      render: vi.fn(), toDataURL: vi.fn(() => 'data:image/png;base64,AAA'),
      camera3: { far: 1000, updateProjectionMatrix: vi.fn() },
      dispose: vi.fn(),
    });
  }
  reset();
  return { state, reset };
});

vi.mock('@thatopen/components', () => {
  class Worlds { create() { return {}; } }
  class FragmentsManager {}
  class SimpleScene { three: any = { background: 'x', add: vi.fn() }; setup = vi.fn(); }
  class SimpleRenderer { three = { render: h.state.render, domElement: { toDataURL: h.state.toDataURL } }; }
  class OrthoPerspectiveCamera { controls = h.state.controls; three = h.state.camera3; }
  class Components {
    get(cls: unknown) { return cls === FragmentsManager ? h.state.fragments : new Worlds(); }
    init() {}
    dispose() { h.state.dispose(); }
  }
  return { Components, Worlds, FragmentsManager, SimpleScene, SimpleRenderer, OrthoPerspectiveCamera };
});

import { BimViewer, type BimViewerHandle } from './BimViewer';

const fetchMock = vi.fn();

beforeEach(() => {
  h.reset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(4) });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

async function renderLoaded(props: Partial<Parameters<typeof BimViewer>[0]> = {}) {
  const ref = createRef<BimViewerHandle>();
  const onModelReady = vi.fn();
  const utils = render(<BimViewer ref={ref} fragmentsUrl="https://x/model.frag" onModelReady={onModelReady} {...props} />);
  await waitFor(() => expect(screen.queryByText('Loading model…')).not.toBeInTheDocument());
  return { ref, onModelReady, ...utils };
}

describe('BimViewer', () => {
  it('loads the fragments file, fits the camera and sizes zoom limits to the model', async () => {
    const { onModelReady } = await renderLoaded();
    expect(fetchMock).toHaveBeenCalledWith('https://x/model.frag');
    expect(h.state.fragments.init).toHaveBeenCalledWith(expect.stringContaining('worker'));
    expect(h.state.fragments.init).not.toHaveBeenCalledWith(expect.stringContaining('unpkg'));
    expect(h.state.fragments.core.load).toHaveBeenCalledWith(expect.any(ArrayBuffer), { modelId: 'main' });
    expect(h.state.controls.dollyToCursor).toBe(false);
    expect(h.state.controls.infinityDolly).toBe(false);
    expect(h.state.controls.fitToBox).toHaveBeenCalledWith(h.state.model.box, false);
    // model diagonal is 50 -> 50*50 = 2500 > 1000 floor
    expect(h.state.controls.maxDistance).toBe(2500);
    expect(h.state.camera3.far).toBe(3750);
    expect(h.state.model.useCamera).toHaveBeenCalledWith(h.state.camera3);
    expect(onModelReady).toHaveBeenCalledOnce();
  });

  it('keeps the 1000 floor for small models and skips the fit for an empty box', async () => {
    h.state.boxEmpty = true;
    await renderLoaded();
    expect(h.state.controls.fitToBox).not.toHaveBeenCalled();
    expect(h.state.controls.maxDistance).toBe(300);
  });

  it('shows the HTTP error when the download fails and never reports ready', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404 });
    const onModelReady = vi.fn();
    render(<BimViewer fragmentsUrl="u" onModelReady={onModelReady} />);
    expect(await screen.findByText('The 3D model could not be downloaded (HTTP 404). Refresh the page to try again.')).toBeInTheDocument();
    expect(screen.queryByText('Loading model…')).not.toBeInTheDocument();
    expect(onModelReady).not.toHaveBeenCalled();
  });

  it('exposes camera state, set-camera and screenshot through the handle', async () => {
    const { ref } = await renderLoaded();
    expect(ref.current!.getCameraState()).toEqual({ position: { x: 1, y: 2, z: 3 }, target: { x: 4, y: 5, z: 6 } });
    ref.current!.setCameraState({ position: { x: 7, y: 8, z: 9 }, target: { x: 0, y: 0, z: 1 } }, true);
    expect(h.state.controls.setLookAt).toHaveBeenCalledWith(7, 8, 9, 0, 0, 1, true);
    expect(ref.current!.getScreenshotDataUrl()).toBe('data:image/png;base64,AAA');
    expect(h.state.render).toHaveBeenCalled();
    expect(h.state.toDataURL).toHaveBeenCalledWith('image/png');
    ref.current!.fitToModel();
    expect(h.state.controls.fitToBox).toHaveBeenLastCalledWith(h.state.model.box, true);
  });

  it('selectByGuid highlights a known guid and reports false for an unknown one', async () => {
    const { ref } = await renderLoaded();
    let ok = false;
    await act(async () => { ok = await ref.current!.selectByGuid('abc'); });
    expect(ok).toBe(true);
    expect(h.state.fragments.highlight).toHaveBeenCalledTimes(1);
    await act(async () => { ok = await ref.current!.selectByGuid('missing'); });
    expect(ok).toBe(false);
    // a second successful select clears the previous highlight first
    await act(async () => { await ref.current!.selectByGuid('def'); });
    expect(h.state.fragments.resetHighlight).toHaveBeenCalledTimes(1);
  });

  it('applies a status overlay per non-empty group and clears it again', async () => {
    const { ref } = await renderLoaded();
    await act(async () => {
      await ref.current!.applyStatusOverlay([
        { guids: ['a'], color: '#ff0000' },
        { guids: [], color: '#00ff00' },
        { guids: ['missing'], color: '#0000ff' },
        { guids: ['b', 'c'], color: '#ffff00' },
      ]);
    });
    expect(h.state.fragments.highlight).toHaveBeenCalledTimes(2);
    expect(h.state.fragments.highlight.mock.calls[0][0].color.getHexString()).toBe('ff0000');
    await act(async () => { await ref.current!.clearStatusOverlay(); });
    expect(h.state.fragments.resetHighlight).toHaveBeenCalledTimes(2);
  });

  it('click-selects the element under the cursor, retrying nearby pixels, and reports misses as null', async () => {
    const onSelect = vi.fn();
    const { container } = await renderLoaded({ onSelect });
    const surface = container.querySelector('.relative > div') as HTMLElement;

    // every probe misses -> 13 ring offsets tried, then null
    fireEvent.click(surface, { clientX: 100, clientY: 50 });
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(null));
    expect(h.state.fragments.raycast).toHaveBeenCalledTimes(13);

    // third probe hits (offset [-3, 0])
    h.state.fragments.raycast.mockReset();
    h.state.fragments.raycast
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ fragments: { modelId: 'main' }, localId: 42 });
    fireEvent.click(surface, { clientX: 100, clientY: 50 });
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith('guid-hit'));
    const mouse = h.state.fragments.raycast.mock.calls[2][0].mouse;
    expect([mouse.x, mouse.y]).toEqual([97, 50]);
    expect(h.state.fragments.modelIdMapToGuids).toHaveBeenCalledWith({ main: new Set([42]) });
  });

  it('disposes the components on unmount', async () => {
    const { unmount } = await renderLoaded();
    unmount();
    expect(h.state.dispose).toHaveBeenCalled();
    expect(h.state.controls.removeEventListener).toHaveBeenCalledWith('update', expect.any(Function));
  });
});
