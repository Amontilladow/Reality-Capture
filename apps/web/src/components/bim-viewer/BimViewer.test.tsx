/* eslint-disable @typescript-eslint/no-explicit-any -- a hand-rolled stand-in for @thatopen/components; typing every fake would add nothing */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRef } from 'react';
import * as THREE from 'three';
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
  class SimpleRenderer { three = { render: h.state.render, domElement: { toDataURL: h.state.toDataURL } }; constructor() { h.state.renderer = this.three; } }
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

  // The hit element is the only one known to be in view; a corner it lacks may be hidden behind it.
  it('does not snap to a corner the clicked element does not have', async () => {
    // Two 2 x 2 m blocks: the clicked one ends at x = 0, one below it starts at x = 0.5.
    const block = (x: number, y: number) => {
      const g = new THREE.BoxGeometry(2, 3, 2).translate(x + 1, y - 1.5, 1);
      return { mesh: { positions: g.getAttribute('position').array, indices: g.getIndex()!.array }, box: new THREE.Box3(new THREE.Vector3(x, y - 3, 0), new THREE.Vector3(x + 2, y, 2)) };
    };
    const items = { 1: block(-2, 0), 2: block(0.5, -3) } as Record<number, ReturnType<typeof block>>;
    const camera = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.1, 100);
    camera.up.set(0, 0, -1); // screen right = +x, screen down = +z
    camera.position.set(0, 10, 0);
    camera.lookAt(0, 0, 0);
    const onPick = vi.fn();
    Object.assign(h.state, { camera3: camera });
    Object.assign(h.state.model, {
      getMergedBox: async () => items[1].box,
      getItemsIdsWithGeometry: async () => [1, 2],
      getBoxes: async (ids: number[]) => ids.map((id) => items[id].box),
      getItemsGeometry: async (ids: number[]) => ids.map((id) => [items[id].mesh]),
    });
    await renderLoaded({ onPick, snapCorners: true });
    h.state.renderer.domElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 800 });
    h.state.fragments.raycast.mockResolvedValue({ localId: 1, fragments: { modelId: 'main' }, point: new THREE.Vector3(0.45, 0, 0) });
    const surface = document.querySelector('.h-full.w-full > div') as HTMLElement;
    // 100 px per metre: the hidden corner is at x = 450, the clicked element's own corner at x = 400.
    fireEvent.click(surface, { clientX: 450, clientY: 400 });
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(1));
    expect(onPick.mock.calls[0][0]).toMatchObject({ snapped: 'crowded' });
    fireEvent.click(surface, { clientX: 402, clientY: 400 });
    await waitFor(() => expect(onPick).toHaveBeenCalledTimes(2));
    expect(onPick.mock.calls[1][0]).toMatchObject({ snapped: true, x: 0, z: 0 });
  });

  it('paints nothing on click when the caller keeps the selection, and still reports the element', async () => {
    const onSelect = vi.fn();
    const { container } = await renderLoaded({ onSelect, multiSelect: true });
    h.state.fragments.raycast.mockResolvedValue({ localId: 7, point: new THREE.Vector3(), fragments: { modelId: 'main' } });
    const surface = container.querySelector('.h-full.w-full > div') as HTMLElement;
    fireEvent.pointerDown(surface);
    fireEvent.click(surface);
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith('guid-hit'));
    expect(h.state.fragments.highlight).not.toHaveBeenCalled();
  });

  it('applies overlay changes one at a time, so an earlier selection is always cleared', async () => {
    const { ref } = await renderLoaded();
    await act(async () => {
      await Promise.all([
        ref.current!.applyStatusOverlay([{ guids: ['a'], color: '#000000' }]),
        ref.current!.applyStatusOverlay([{ guids: ['a', 'b'], color: '#000000' }]),
      ]);
    });
    expect(h.state.fragments.resetHighlight).toHaveBeenCalledTimes(1);
  });
});
