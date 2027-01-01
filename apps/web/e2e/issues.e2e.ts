import type { Page } from '@playwright/test';
import { expect, openAs, PROJECT_A, test } from './app';

const TITLE = 'Browser: beam clashes with duct';

async function pick(page: Page, box: string, option: RegExp | string) {
  await page.getByRole('dialog').getByRole('combobox', { name: box }).click();
  await page.getByRole('option', { name: option }).click();
}

test('an issue goes from raised to resolved between two people', async ({ browser, page, contextOptions, userAgent }) => {
  const other = await browser.newContext({ ...contextOptions, userAgent: `${userAgent} client/10.99.0.1` });
  const assignee = await other.newPage();

  await openAs(page, 'lead@a.test', `/projects/${PROJECT_A}/issues`);
  await page.getByRole('button', { name: 'New issue' }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Title *').fill(TITLE);
  await form.getByRole('button', { name: 'Create issue' }).click();
  await expect(form, 'stays open without the required fields').toBeVisible();
  await pick(page, 'Assignee', /Synthetic Member/);
  await form.getByLabel('Deadline *').fill('2030-01-31');
  await pick(page, 'Discipline *', 'Structural');
  await form.getByRole('button', { name: 'Create issue' }).click();
  await expect(form).toBeHidden();
  await page.getByText(TITLE).first().click();
  await expect(page.getByRole('heading', { name: TITLE })).toBeVisible();

  // The assignee finds it in the notifications, does the work and cannot accept it.
  await openAs(assignee, 'member@a.test', '/notifications');
  await expect(assignee.getByText(TITLE).first()).toBeVisible();
  await assignee.goto(`/projects/${PROJECT_A}/issues`);
  await assignee.getByText(TITLE).first().click();
  await assignee.getByLabel('Corrective action taken').fill('Duct moved 200 mm');
  await assignee.getByRole('button', { name: 'Submit for verification' }).click();
  const card = assignee.locator('#corrective-card');
  await expect(card.getByText('Attach a photo or video of the completed work, or the remedy document'), 'not without proof of the work').toBeVisible();
  await card.getByLabel('Upload evidence files').setInputFiles({
    name: 'repair.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
  });
  await expect(assignee.getByRole('img', { name: 'repair.png' })).toBeVisible();
  await card.screenshot({ path: process.env.SHOT_CARD ?? 'test-results/card.png' });
  await assignee.getByRole('button', { name: 'Submit for verification' }).click();
  await expect(assignee.getByLabel('Corrective action record')).toContainText('Duct moved 200 mm');
  await expect(assignee.getByRole('button', { name: 'RESOLVED' })).toHaveCount(0);

  await page.reload();
  if (!await page.getByRole('heading', { name: TITLE }).isVisible()) await page.getByText(TITLE).first().click();
  await expect(page.getByRole('heading', { name: 'Verify the corrective action' })).toBeVisible();
  await page.getByRole('button', { name: 'RESOLVED' }).click();
  await expect(page.getByRole('heading', { name: 'Verify the corrective action' })).toBeHidden();
  await expect(page.getByText('Resolved', { exact: true }).first()).toBeVisible();
  await other.close();
});
