/* eslint-disable @typescript-eslint/no-explicit-any -- test stand-ins for three classes */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import * as THREE from 'three';

// jsdom has no WebGL; the loader and renderer are stand-ins so the material can be inspected.
const h = vi.hoisted(() => ({ materials: [] as any[], onLoad: null as null | ((t: unknown) => void), calls: [] as { url: string; onLoad: (t: unknown) => void; onError: () => void }[] }));
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  return {
    ...actual,
    MeshBasicMaterial: class extends actual.MeshBasicMaterial {
      constructor(p?: any) { super(p); h.materials.push(this); }
    },
    TextureLoader: class { load(url: string, onLoad: (t: unknown) => void, _p: unknown, onError: () => void) { h.onLoad = onLoad; h.calls.push({ url, onLoad, onError }); } },
    WebGLRenderer: class {
      domElement = document.createElement('canvas');
      setPixelRatio() {} setSize() {} render() {} dispose() {}
    },
  };
});

import { ThreeJsViewer } from './ThreeJsViewer';

describe('panorama brightness', () => {
  it('drops the dark placeholder tint once the photo has loaded', () => {
    render(<ThreeJsViewer imageUrl="https://x/pano.jpg" hotspots={[]} />);
    const material = h.materials[0];
    expect(material.color.getHex()).toBe(0x182631);
    const texture = new THREE.Texture();
    h.onLoad!(texture);
    expect(material.color.getHex()).toBe(0xffffff);
    expect(material.map).toBe(texture);
  });
});

describe('panorama download', () => {
  const loading = () => screen.queryByText('Loading panorama…');
  const reset = () => { h.calls.length = 0; h.materials.length = 0; };

  it('shows loading, then a clear message with a working retry when the download fails', () => {
    reset();
    const onRetry = vi.fn();
    render(<ThreeJsViewer imageUrl="https://x/missing.jpg" hotspots={[]} onRetry={onRetry} />);
    expect(loading()).toBeInTheDocument();
    act(() => h.calls[0].onError());
    expect(loading()).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('could not be loaded');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
    expect(h.calls).toHaveLength(2);
    expect(loading()).toBeInTheDocument();
    act(() => h.calls[1].onLoad(new THREE.Texture()));
    expect(loading()).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('gives up on a request that never answers', () => {
    reset();
    vi.useFakeTimers();
    render(<ThreeJsViewer imageUrl="https://x/slow.jpg" hotspots={[]} />);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('ignores an earlier camera that finishes or fails after another was chosen', () => {
    reset();
    const view = render(<ThreeJsViewer imageUrl="https://x/a.jpg" hotspots={[]} />);
    view.rerender(<ThreeJsViewer imageUrl="https://x/b.jpg" hotspots={[]} />);
    const late = new THREE.Texture();
    const dispose = vi.spyOn(late, 'dispose');
    act(() => h.calls[0].onLoad(late));
    expect(loading()).toBeInTheDocument();
    expect(h.materials[1].map).toBeNull();
    expect(dispose).toHaveBeenCalled();
    act(() => h.calls[0].onError());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
