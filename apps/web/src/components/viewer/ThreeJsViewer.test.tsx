/* eslint-disable @typescript-eslint/no-explicit-any -- test stand-ins for three classes */
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import * as THREE from 'three';

// jsdom has no WebGL; the loader and renderer are stand-ins so the material can be inspected.
const h = vi.hoisted(() => ({ materials: [] as any[], onLoad: null as null | ((t: unknown) => void) }));
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  return {
    ...actual,
    MeshBasicMaterial: class extends actual.MeshBasicMaterial {
      constructor(p?: any) { super(p); h.materials.push(this); }
    },
    TextureLoader: class { load(_url: string, onLoad: (t: unknown) => void) { h.onLoad = onLoad; } },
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
