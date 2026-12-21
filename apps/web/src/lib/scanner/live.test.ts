import { describe, it, expect } from 'vitest';
import { isSteady, quadArea } from './live';

const quad = (x: number, y: number, w: number, h: number) => ({
  topLeft: { x, y }, topRight: { x: x + w, y }, bottomRight: { x: x + w, y: y + h }, bottomLeft: { x, y: y + h },
});

describe('live page finding helpers', () => {
  it('measures the page area', () => expect(quadArea(quad(10, 10, 200, 100))).toBe(20000));
  it('is steady only when every corner stays within tolerance', () => {
    expect(isSteady(quad(10, 10, 200, 100), quad(12, 11, 200, 100), 1000)).toBe(true);
    expect(isSteady(quad(10, 10, 200, 100), quad(80, 10, 200, 100), 1000)).toBe(false);
  });
});
