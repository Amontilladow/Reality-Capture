import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import StlPreview from './StlPreview';

const gl = vi.hoisted(() => ({ available: true, renders: 0, disposed: 0, sizes: [] as Array<[number, number]> }));
vi.mock('three', async (orig) => {
  const actual = await orig<typeof import('three')>();
  class FakeRenderer {
    domElement = document.createElement('canvas');
    constructor() { if (!gl.available) throw new Error('Error creating WebGL context.'); }
    setPixelRatio() {}
    setSize(w: number, h: number) { gl.sizes.push([w, h]); }
    render() { gl.renders += 1; }
    dispose() { gl.disposed += 1; }
  }
  return { ...actual, WebGLRenderer: FakeRenderer };
});

const ASCII_STL = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n';
const stl = () => new TextEncoder().encode(ASCII_STL).buffer as ArrayBuffer;

beforeEach(() => {
  Object.assign(gl, { available: true, renders: 0, disposed: 0, sizes: [] });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe('StlPreview', () => {
  it('renders a parsed model with orbit help and cleans up on unmount', () => {
    const { container, unmount } = render(<StlPreview bytes={stl()} />);
    expect(screen.getByText('Drag to rotate, scroll or pinch to zoom, right-drag to pan.')).toBeInTheDocument();
    expect(container.querySelector('canvas')).not.toBeNull();
    expect(gl.renders).toBe(1);
    expect(gl.sizes[0]).toEqual([800, 500]);
    unmount();
    expect(gl.disposed).toBe(1);
    expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
  });

  it('falls back to a download hint without WebGL', () => {
    gl.available = false;
    render(<StlPreview bytes={stl()} />);
    expect(screen.getByText('This 3D model could not be shown here. Download it to open it on your device.')).toBeInTheDocument();
  });
});
