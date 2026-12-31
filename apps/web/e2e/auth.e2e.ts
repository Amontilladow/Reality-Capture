import { expect, openAs, PASSWORD, PROJECT_A, test } from './app';

test('the first day: sign in, skip the tour for good, stay signed in after a reload, sign out', async ({ page }) => {
  await page.goto(`/projects/${PROJECT_A}/issues`);
  await expect(page).toHaveURL('/login');
  await page.getByLabel('Work email').fill('member@a.test');
  await page.getByLabel('Password').fill('Wrong-Pass-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText(/invalid|incorrect/i);

  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(`/projects/${PROJECT_A}/issues`); // the page first asked for
  await expect(page.getByRole('heading', { name: 'Issues', level: 1 })).toBeVisible();

  await page.getByRole('dialog').getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Issues', level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL('/login');
  await page.goto('/projects');
  await expect(page).toHaveURL('/login');
});

test('signing out in one tab ends the session in the other', async ({ page, context }) => {
  await openAs(page, 'member@a.test', '/projects');
  await expect(page.getByTestId('project-door')).toBeVisible();
  const second = await context.newPage();
  await second.goto('/projects');
  await expect(second.getByTestId('project-door')).toBeVisible();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL('/login');
  await second.reload();
  await expect(second).toHaveURL('/login');
});

test('someone outside the project sees nothing of it', async ({ page }) => {
  await openAs(page, 'outsider@a.test', '/projects');
  await expect(page.getByText('You have not been added to a project yet.')).toBeVisible();
  for (const section of ['', '/issues', '/site-drawings', '/bim', '/nexus/cost']) {
    await page.goto(`/projects/${PROJECT_A}${section}`);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#root')).not.toContainText('Synthetic Tower A');
  }
});
