import { createRequire } from 'node:module';
import { expect, openAs, PROJECT_A, test } from './app';

const { PDFDocument } = createRequire(new URL('../../api/package.json', import.meta.url))('pdf-lib');

test('a drawing is registered, opened and found by someone on site', async ({ page, browser, userAgent }) => {
  const doc = await PDFDocument.create();
  doc.addPage([842, 595]).drawText('Synthetic sheet', { x: 50, y: 500, size: 24 });
  const hub = `/projects/${PROJECT_A}/site-drawings`;

  await openAs(page, 'control@a.test', hub);
  await page.getByRole('button', { name: 'More drawing actions' }).click();
  await page.getByRole('menuitem', { name: 'Register a drawing' }).click();
  const form = page.getByRole('dialog');
  await form.locator('input[type=file]').setInputFiles({ name: 'SYN-SD-ST-900.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  await form.getByLabel('Drawing number').fill('SYN-SD-ST-900');
  await form.getByLabel('Revision').fill('00');
  await form.getByLabel('Title').fill('Browser sheet');
  await form.getByLabel('Discipline').fill('Structural');
  await form.locator('.btn-primary').click();
  await expect(form).toBeHidden();
  await expect(page.getByText('SYN-SD-ST-900').filter({ visible: true }).first()).toBeVisible();

  const site = await browser.newContext({ userAgent: `${userAgent} client/10.99.0.2` });
  const reader = await site.newPage();
  await openAs(reader, 'builder@a.test', hub);
  await reader.getByText('SYN-SD-ST-900').filter({ visible: true }).first().click();
  await reader.getByRole('button', { name: 'Open PDF' }).click();
  const sheet = reader.locator('canvas[aria-label^="Site drawing page"]');
  await expect(sheet).toBeVisible();
  // Something is really drawn on the sheet, not just an empty canvas.
  await expect.poll(() => sheet.evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 0 && data[i] + data[i + 1] + data[i + 2] < 300) dark++;
    return dark;
  })).toBeGreaterThan(50);

  // Site staff cannot register drawings, and are told so.
  await reader.goto(hub);
  await reader.getByRole('button', { name: 'More drawing actions' }).click();
  await reader.getByRole('menuitem', { name: 'Register a drawing' }).click();
  await reader.getByRole('dialog').locator('input[type=file]').setInputFiles({ name: 'other.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  await expect(reader.getByRole('dialog')).toContainText(/permission/i);
  await site.close();
});
