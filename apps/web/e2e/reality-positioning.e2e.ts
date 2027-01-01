import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { API, expect, openAs, PASSWORD, PROJECT_A, test } from './app';
import { WEB_ORIGIN } from './playwright.config';

const apiRequire = createRequire(new URL('../../api/package.json', import.meta.url));
const sharp = apiRequire('sharp');
const { PDFDocument, rgb } = apiRequire('pdf-lib');
const HOUSE = new URL('../../ifc-service/test-fixtures/IfcOpenHouse_IFC4.ifc', import.meta.url).pathname;
const SHOTS = process.env.SHOTS_DIR;

// A synthetic 2:1 panorama: coloured quarters with their names, so direction is visible.
async function panorama(tint: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024"><rect width="2048" height="1024" fill="${tint}"/>
    ${['LEFT EDGE', 'QUARTER', 'CENTRE', 'THREE QUARTERS'].map((t, i) => `<rect x="${i * 512 + 20}" y="420" width="472" height="180" fill="#ffffff"/><text x="${i * 512 + 40}" y="530" font-size="52" font-family="sans-serif">${t}</text>`).join('')}</svg>`;
  return sharp(Buffer.from(svg)).jpeg().toBuffer();
}

test('a 360° photo is placed, aimed, compared and surveyed in the model and on the plan', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openAs(page, 'admin@a.test', `/projects/${PROJECT_A}/bim`);
  const login = await page.context().request.post(`${API}/auth/login`, { data: { email: 'admin@a.test', password: PASSWORD }, headers: { origin: WEB_ORIGIN } });
  const headers = { origin: WEB_ORIGIN, authorization: `Bearer ${(await login.json()).data.tokens.accessToken}` };
  const req = page.context().request;
  const call = async (method: 'get' | 'post' | 'put', path: string, data?: unknown) => {
    const res = await req[method](`${API}/projects/${PROJECT_A}${path}`, { data, headers });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBeTruthy();
    return (await res.json()).data;
  };
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

  const building = await call('post', '/buildings', { name: 'Villa 12' });
  const level = await call('post', `/buildings/${building.id}/levels`, { name: 'Ground', levelOrder: 0 });

  await page.getByRole('button', { name: /upload/i }).first().click();
  const form = page.getByRole('dialog');
  await form.locator('input[type=file]').setInputFiles({ name: 'positioning-house.ifc', mimeType: 'application/x-step', buffer: readFileSync(HOUSE) });
  await form.getByRole('button', { name: 'Upload', exact: true }).click();
  await form.getByText('Close', { exact: true }).click();

  // Other specs upload the same file into this project, so wait for this upload by name and select it by id.
  let modelId = '';
  await expect(async () => {
    const own = (await call('get', '/bim/models')).find((m: { name: string }) => m.name === 'positioning-house');
    expect(own?.status).toBe('ready');
    modelId = own.id;
  }).toPass({ timeout: 30_000 });

  // ── Place a new camera point by clicking the model. ──
  await page.goto(`/projects/${PROJECT_A}/reality?model=${modelId}`);
  await page.getByRole('button', { name: 'Place camera' }).click();
  const panel = page.getByTestId('place-camera');
  const model = page.getByRole('region', { name: 'BIM model' }).locator('canvas').first();
  await expect(model).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(async () => {
    const { width, height } = (await model.boundingBox())!;
    await model.click({ position: { x: width * 0.6, y: height * 0.45 } });
    await expect(panel.getByRole('button', { name: 'Create camera point here' })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 40_000 });
  await panel.getByRole('combobox', { name: 'Building and floor' }).click();
  await page.getByRole('option', { name: 'Villa 12 · Ground' }).click();
  await panel.getByLabel('New camera point name').fill('Lobby');
  await shot('1-place');
  await panel.getByRole('button', { name: 'Create camera point here' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByText('Position from placed in the model')).toBeVisible();

  const [spot] = await call('get', '/captures/locations');
  expect(spot.modelId).toBeTruthy();

  // ── Two dates of 360° photos at that point, through the real upload path. ──
  for (const [tint, capturedAt] of [['#7a8fa6', '2026-11-01T08:00:00Z'], ['#a68f7a', '2026-12-15T08:00:00Z']]) {
    const file = await panorama(tint);
    const up = await call('post', '/captures/upload-url', { filename: `pano-${capturedAt.slice(0, 10)}.jpg`, mimeType: 'image/jpeg', sizeBytes: file.length, captureType: 'photo_360', locationId: spot.id });
    const put = await req.put(up.uploadUrl, { data: file, headers: { 'content-type': 'image/jpeg' } });
    expect(put.ok()).toBeTruthy();
    await call('post', '/captures', { storageKey: up.storageKey, originalSizeBytes: file.length, originalMimeType: 'image/jpeg', captureType: 'photo_360', capturedAt, locationId: spot.id, title: `Lobby ${capturedAt.slice(0, 10)}` });
  }
  await expect(async () => {
    const list = await call('get', `/captures?locationId=${spot.id}`);
    expect(list.filter((c: { status: string }) => c.status === 'ready')).toHaveLength(2);
  }).toPass({ timeout: 30_000 });
  await page.reload();
  const site = page.getByRole('region', { name: 'Site reality' });
  await expect(site.locator('canvas:not([data-testid=loupe])').first()).toBeVisible();
  await expect(site.getByText('Loading panorama…')).toBeHidden();

  // ── Height and survey coordinates. ──
  await page.getByRole('button', { name: 'Camera details' }).click();
  await page.getByLabel(/^Height above floor/).fill('1.5');
  await page.getByLabel(/^Easting/).fill('235005');
  await page.getByLabel(/^Northing/).fill('2700004');
  await page.getByRole('button', { name: 'Save position' }).click();
  await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
  await shot('2-details');
  await page.getByRole('button', { name: 'Camera details' }).click();

  // ── Survey control (exact points over the API) then moves the position to the surveyed one. ──
  await call('put', '/reality/survey-control', { modelId, points: [
    { easting: 235000, northing: 2700000, elevation: 10, model: { x: 0, y: 0, z: 0 } },
    { easting: 235010, northing: 2700000, elevation: 10, model: { x: 10, y: 0, z: 0 } },
  ] });
  await page.reload();
  await expect(page.getByText('Position from survey coordinates')).toBeVisible();

  // ── Compare the two dates side by side. ──
  await page.getByRole('combobox', { name: 'Compare with another date' }).click();
  await page.getByRole('option', { name: /01 Nov 2026/ }).click();
  await expect(site.locator('canvas:not([data-testid=loupe])')).toHaveCount(2);
  await page.waitForTimeout(1500);
  await shot('3-compare');

  // ── Zoom follows both ways, on both dates, by wheel and by pinch. ──
  await page.getByRole('button', { name: 'Align view' }).click();
  await expect(page.getByText('Position linked, direction not aligned')).toBeHidden();
  const photos = site.locator('canvas[data-fov]');
  await expect(photos).toHaveCount(2);
  const lens = page.locator('[data-fov]:not(canvas)');
  const fovs = async () => [await photos.nth(0).getAttribute('data-fov'), await photos.nth(1).getAttribute('data-fov'), await lens.getAttribute('data-fov')];
  const together = async () => {
    await expect.poll(async () => new Set(await fovs()).size).toBe(1);
    return Number((await fovs())[0]);
  };
  await photos.nth(0).hover();
  await page.mouse.wheel(0, -600);
  await expect.poll(async () => Number((await fovs())[2])).toBeLessThan(60);
  const zoomed = await together();
  await lens.hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(async () => Number((await fovs())[0])).toBeGreaterThan(zoomed);
  const out = await together();
  await photos.nth(1).evaluate((canvas) => {
    const box = canvas.getBoundingClientRect();
    const at = (type: string, id: number, dx: number, target: EventTarget) => target.dispatchEvent(new PointerEvent(type,
      { bubbles: true, pointerId: id, pointerType: 'touch', clientX: box.x + box.width / 2 + dx, clientY: box.y + box.height / 2 }));
    at('pointerdown', 11, -40, canvas); at('pointerdown', 12, 40, canvas);
    at('pointermove', 12, 120, window);
    at('pointerup', 11, -40, window); at('pointerup', 12, 120, window);
  });
  await expect.poll(async () => Number((await fovs())[0])).toBeLessThan(out);
  await together();


  // ── A floor plan pin opens the panorama, and takes a viewing direction. ──
  const doc = await PDFDocument.create();
  const sheet = doc.addPage([842, 595]);
  sheet.drawRectangle({ x: 100, y: 100, width: 640, height: 390, borderColor: rgb(0, 0, 0), borderWidth: 3 });
  sheet.drawText('Ground floor plan (synthetic)', { x: 120, y: 510, size: 20 });
  await page.goto(`/projects/${PROJECT_A}/captures?view=map`);
  await page.getByRole('button', { name: 'Upload plan' }).click();
  const plan = page.getByRole('dialog');
  await plan.locator('input[type=file]').setInputFiles({ name: 'ground.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  await plan.locator('.btn-primary').click();
  await expect(plan).toBeHidden({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Assign camera location' }).click();
  const drawing = page.locator('canvas[aria-label="Floor plan drawing"]');
  await expect(drawing).toBeVisible();
  await page.waitForTimeout(1000);
  await drawing.click({ position: { x: 300, y: 250 } });
  const pin = page.getByRole('dialog', { name: 'Pin' });
  await expect(pin).toBeVisible();
  const file = await panorama('#7aa68a');
  await pin.getByLabel('This is a 360° photo').check();
  await pin.locator('input[type=file]').first().setInputFiles({ name: 'plan-pano.jpg', mimeType: 'image/jpeg', buffer: file });
  await expect(pin.getByText('History (1)')).toBeVisible({ timeout: 20_000 });
  await expect(async () => {
    await page.reload();
    await page.waitForLoadState('networkidle');
    await drawing.click({ position: { x: 300, y: 250 }, timeout: 3000, force: true });
    await expect(pin.getByRole('button', { name: 'Height, direction and survey' })).toBeVisible({ timeout: 2000 });
    await expect(pin.locator('canvas:not([data-testid=loupe])').first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  await pin.getByRole('button', { name: 'Height, direction and survey' }).click();
  await pin.getByLabel('Viewing direction in degrees').fill('90');
  await pin.getByRole('button', { name: 'Save direction' }).click();
  await expect(pin.getByRole('button', { name: 'Clear' })).toBeVisible();
  await page.waitForTimeout(1000);
  await shot('4-pin');
});
