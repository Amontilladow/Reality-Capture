import { readFileSync } from 'node:fs';
import { expect, openAs, PROJECT_A, test } from './app';

// Every page in App.tsx, read from the file itself: a new page is covered as soon as it has a route.
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const VALUES: Record<string, string> = { projectId: PROJECT_A, tab: 'planning', recordType: 'ncr', token: 'not-a-real-link' };
const paths = [...app.matchAll(/<Route path="([^"*]+)"/g)]
  .map(([, route]) => route.replace(/:(\w+)/g, (_, name: string) => VALUES[name] ?? 'd0000000-0000-4000-8000-00000000dead'));

test('finds the pages', () => { expect(paths.length).toBeGreaterThan(70); });

// The administrator reaches every page. The client may see the least, so its pages must cope with refusals.
for (const email of ['admin@a.test', 'client@a.test']) {
  test.describe(email, () => {
    for (const url of paths) {
      test(url, async ({ page }) => {
        await openAs(page, email, url);
        await page.waitForLoadState('networkidle');
        // The network can go quiet while a slow machine still starts the page's code, so wait for the content itself.
        await expect.poll(async () => (await page.locator('#root').innerText()).trim().length, { message: 'the page is empty', timeout: 15_000 }).toBeGreaterThan(20);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, 'the page scrolls sideways').toBeLessThanOrEqual(1);
      });
    }
  });
}
