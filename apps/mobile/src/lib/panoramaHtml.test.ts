import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPanoramaHtml } from './panoramaHtml';

const url = 'https://storage.example.com/c1/captures/pano.jpg?X-Amz-Signature=abc123&X-Amz-Expires=900';

test('produces a complete HTML document', () => {
  const html = buildPanoramaHtml(url);
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.trimEnd().endsWith('</html>'));
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" \/>/);
});

test('loads the given image URL into the Three.js texture loader', () => {
  const html = buildPanoramaHtml(url);
  assert.ok(html.includes(`loader.load('${url}', function (texture)`));
  assert.equal(html.split(url).length - 1, 1);
});

test('pins the Three.js build it loads from the CDN', () => {
  assert.ok(buildPanoramaHtml(url).includes('<script src="https://unpkg.com/three@0.169.0/build/three.min.js"></script>'));
});

test('uses the dark default background and accepts a custom one', () => {
  assert.ok(buildPanoramaHtml(url).includes('background: #0A141C;'));
  const custom = buildPanoramaHtml(url, '#FFFFFF');
  assert.ok(custom.includes('background: #FFFFFF;'));
  assert.ok(!custom.includes('background: #0A141C;'));
});

test('shows a loading message and an error message for a failed image', () => {
  const html = buildPanoramaHtml(url);
  assert.ok(html.includes('<div id="loading">Loading panorama…</div>'));
  assert.ok(html.includes("textContent = 'Could not load panorama image.'"));
});

test('clamps zoom between 20 and 100 degrees and looking up/down to ±85', () => {
  const html = buildPanoramaHtml(url);
  assert.ok(html.includes('camera.fov = Math.min(100, Math.max(20, camera.fov + e.deltaY * 0.04));'));
  assert.ok(html.includes('camera.fov = Math.min(100, Math.max(20, pinchStartFov * scale));'));
  assert.ok(html.includes('lat = Math.max(-85, Math.min(85, lat));'));
});

test('renders the sphere inside-out so the image is seen from the centre', () => {
  const html = buildPanoramaHtml(url);
  assert.ok(html.includes('new THREE.SphereGeometry(500, 60, 40)'));
  assert.ok(html.includes('geometry.scale(-1, 1, 1);'));
});
