import { expect, openAs, PROJECT_A, test } from './app';

const HOUSE = new URL('../../ifc-service/test-fixtures/IfcOpenHouse_IFC4.ifc', import.meta.url).pathname;

test('an IFC model is uploaded, opened in 3D, and gets a pin with its issue', async ({ page }) => {
  await openAs(page, 'admin@a.test', `/projects/${PROJECT_A}/bim`);
  await page.getByRole('button', { name: /upload/i }).first().click();
  const form = page.getByRole('dialog');
  await form.locator('input[type=file]').setInputFiles(HOUSE);
  await form.getByRole('button', { name: 'Upload', exact: true }).click();
  await form.getByText('Close', { exact: true }).click();

  await expect(page.getByText('40 elements')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('link', { name: 'Open viewer' }).click();

  // A click on the wall of the house selects it: the model is really drawn, and the camera is on it.
  const canvas = page.locator('canvas').first();
  await expect(canvas).toBeVisible();
  await page.waitForLoadState('networkidle');
  const details = page.locator('aside').last();
  await expect(async () => {
    const { width, height } = (await canvas.boundingBox())!;
    await canvas.click({ position: { x: width * 0.65, y: height * 0.35 } });
    await expect(details.getByRole('button', { name: '+ Create new pin' })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  await expect(details).toContainText(/wall/i);
  await details.getByRole('button', { name: '+ Create new pin' }).click();
  await details.getByPlaceholder('New pin name').fill('Browser pin');
  await details.getByRole('button', { name: 'Create pin' }).click();
  await expect(details.getByText('Linked pin:')).toBeVisible();
  await details.getByRole('link', { name: 'View in Issues' }).click();
  await expect(page.getByRole('heading', { name: 'Browser pin' })).toBeVisible();
});
