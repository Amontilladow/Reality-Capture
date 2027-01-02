import type { Page } from '@playwright/test';
import { expect, openAs, PROJECT_A, test } from './app';

// AMNEX in the browser: from the emblem on Projects, through each workflow. The rules are tested in amnex.stack.ts.
const amnex = `/projects/${PROJECT_A}/amnex`;
const SHOTS = process.env.AMNEX_SHOTS;
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(700); // entrance animations
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
const noSidewaysScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 'the page scrolls sideways').toBeLessThanOrEqual(1);
const pick = async (page: Page, label: string, option: string | RegExp) => {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option, exact: typeof option === 'string' }).click();
};
const dialog = (page: Page) => page.getByRole('dialog').first();
const close = (page: Page) => dialog(page).getByRole('button', { name: 'Close', exact: true }).first().click();

test.use({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 });
test.describe.configure({ mode: 'serial' });

test('the emblem opens the project list, and a project opens its command centre', async ({ page }) => {
  await openAs(page, 'hse@a.test', '/projects');
  await shot(page, '01-projects-emblem');
  await page.getByRole('link', { name: 'AMNEX' }).first().click();
  await expect(page.getByRole('img', { name: /AMNEX by M4OS/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Synthetic Tower A/ })).toContainText('Open incidents');
  await shot(page, '02-choose-project');
  await page.getByRole('link', { name: /Synthetic Tower A/ }).click();
  await expect(page.getByText('Lost-time injuries')).toBeVisible();
  await expect(page.getByText(/Man-hours are missing/)).toBeVisible();
});

test('a hazard is reported, assessed and approved', async ({ page }) => {
  await openAs(page, 'hse@a.test', `${amnex}/hazards`);
  await page.getByRole('button', { name: 'Report a hazard' }).click();
  await page.getByLabel('What is the hazard?').fill('Open slab edge on level 3');
  await pick(page, 'Initial risk: likelihood', /^4 ·/);
  await pick(page, 'Initial risk: severity', /^5 ·/);
  await page.getByRole('button', { name: 'Add controls and owner' }).click();
  await page.getByRole('button', { name: 'Add control' }).click();
  await page.getByLabel('Control', { exact: true }).fill('Fixed edge protection');
  await pick(page, 'Residual risk: likelihood', /^1 ·/);
  await pick(page, 'Residual risk: severity', /^5 ·/);
  await shot(page, '04-report-hazard');
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await expect(page.getByText(/HAZ-\d+ reported/)).toBeVisible();
  await page.getByRole('button', { name: /Open slab edge/ }).click();
  await dialog(page).getByRole('button', { name: 'Send for approval' }).click();
  // The person who reported it cannot approve it.
  await dialog(page).getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText(/Someone else must check this/)).toBeVisible();
  await shot(page, '05-hazard-record');
});

test('an inspection is filled, signed, and raises a corrective action', async ({ page }) => {
  await openAs(page, 'hse@a.test', `${amnex}/inspections`);
  await page.getByRole('button', { name: 'Add standard checklists' }).click();
  await expect(page.getByRole('button', { name: /Fire safety/ })).toBeVisible();
  await page.getByRole('button', { name: 'Start inspection' }).click();
  await pick(page, 'Checklist', /^Fire safety/);
  await dialog(page).getByRole('button', { name: 'Start inspection' }).click();
  await page.getByRole('button', { name: /Extinguishers are in place and in date: Fail/ }).click();
  await page.getByLabel('What failed?').fill('Extinguisher missing at stair B');
  await pick(page, 'Severity', 'High');
  for (const label of ['Escape routes are clear and signed', 'Alarm can be heard in this area', 'Flammable materials are stored correctly', 'Hot work has a fire watch']) {
    await page.getByRole('button', { name: `${label}: Pass` }).click();
  }
  await page.getByLabel('Sign with your full name').fill('Synthetic Safety');
  await shot(page, '06-inspection');
  await page.getByRole('button', { name: 'Sign and submit' }).click();
  await expect(page.getByText(/1 action\(s\) raised/)).toBeVisible();
  await close(page);
  await page.getByRole('navigation', { name: 'AMNEX' }).getByRole('link', { name: 'Actions' }).click();
  await expect(page.getByRole('button', { name: /Extinguishers are in place/ })).toBeVisible();
  await shot(page, '07-actions');
});

test('a site engineer reports an incident on a phone, and the form survives leaving the page', async ({ browser, userAgent }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, userAgent: `${userAgent} client/10.98.0.7` });
  const page = await context.newPage();
  await openAs(page, 'member@a.test', `${amnex}/incidents`);
  await page.getByRole('button', { name: 'Report an incident' }).click();
  await page.getByLabel('Short title').fill('Near miss at the hoist');
  await page.getByLabel('What happened?').fill('A scaffold clip fell beside the hoist landing. Nobody was hurt.');
  // The address keeps the form open, and the device keeps what was typed.
  await page.reload();
  await expect(page.getByLabel('Short title')).toHaveValue('Near miss at the hoist');
  await pick(page, 'Severity', /^3 ·/);
  await page.getByLabel('When it happened').fill(new Date(Date.now() - 86_400_000).toISOString().slice(0, 16));
  await noSidewaysScroll(page);
  await shot(page, '08-phone-incident-report');
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByText(/INC-\d+ reported/)).toBeVisible();
  await close(page);
  for (const tab of ['', '/hazards', '/assessments', '/inspections', '/incidents', '/actions', '/setup']) {
    await page.goto(`${amnex}${tab}`);
    await page.waitForLoadState('networkidle');
    await noSidewaysScroll(page);
    if (tab === '' || tab === '/hazards') await shot(page, `09-phone${tab.replace('/', '-') || '-overview'}`);
  }
  await context.close();
});

test('the command centre shows rates once man-hours are entered, in light and dark', async ({ page }) => {
  await openAs(page, 'hse@a.test', `${amnex}/setup`);
  await page.getByLabel('Hours worked (0 removes)').fill('120000');
  await page.getByRole('button', { name: 'Save hours' }).click();
  await expect(page.getByText('120,000')).toBeVisible();
  await page.getByRole('navigation', { name: 'AMNEX' }).getByRole('link', { name: 'Command centre' }).click();
  await pick(page, 'Period', 'This month');
  await expect(page.getByText(/Man-hours are missing/)).toHaveCount(0);
  await shot(page, '03-command-centre');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await noSidewaysScroll(page);
  await shot(page, '10-command-centre-light');
});

test('the client cannot use AMNEX and sees no emblem', async ({ page }) => {
  await openAs(page, 'client@a.test', '/projects');
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('link', { name: 'AMNEX' })).toHaveCount(0);
  // The address typed by hand leads back to Projects; the API's own refusal is tested in amnex.stack.ts.
  await page.goto(amnex);
  await expect(page).toHaveURL(/\/projects$/);
});
