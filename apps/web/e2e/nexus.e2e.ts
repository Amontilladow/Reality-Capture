import type { Page } from '@playwright/test';
import { sampleBoq, sampleXer } from '../../api/src/modules/nexus/test-fixtures';
import { expect, openAs, PROJECT_A, test } from './app';

const nexus = `/projects/${PROJECT_A}/nexus`;
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Nexus' });

test('a schedule and a BOQ are imported, and only record managers see the money', async ({ page, browser, userAgent }) => {
  await openAs(page, 'lead@a.test', `${nexus}/planning`);
  await page.getByLabel('Import XER or XML').setInputFiles({ name: 'plan.xer', mimeType: 'application/octet-stream', buffer: Buffer.from(sampleXer()) });
  await expect(page.getByRole('heading', { name: 'Activities in R1' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Gantt chart' })).toBeVisible();
  await expect(page.getByText('A1000').first()).toBeVisible();

  await tabs(page).getByRole('link', { name: 'Quantities' }).click();
  await page.getByLabel('Import BOQ (.xlsx)').setInputFiles({
    name: 'boq.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await sampleBoq([['C.1', 'Columns', 'm3', 10, 100]])),
  });
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('dialog').getByRole('button').last().click();
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);

  await tabs(page).getByRole('link', { name: 'Cost', exact: true }).click();
  await expect(page.getByText(/^Contract \(/)).toBeVisible();
  await tabs(page).getByRole('link', { name: 'Overview' }).click();
  await expect(page.getByText(/^Contract BOQ/)).toBeVisible();

  const engineer = await (await browser.newContext({ userAgent: `${userAgent} client/10.99.0.3` })).newPage();
  await openAs(engineer, 'member@a.test', nexus);
  await expect(engineer.getByText('Critical activities')).toBeVisible();
  await expect(engineer.getByText(/^Contract BOQ/)).toHaveCount(0);
  await tabs(engineer).getByRole('link', { name: 'Cost', exact: true }).click();
  await expect(engineer.getByText(/permission/i).first()).toBeVisible();
  await expect(engineer.getByText(/^Contract \(/)).toHaveCount(0);
  await engineer.context().close();
});
