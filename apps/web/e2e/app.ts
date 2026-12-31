import { randomInt } from 'node:crypto';
import { expect, test as base, type Page } from '@playwright/test';
import { PASSWORD, PROJECT_A, PROJECT_B } from '../../api/test/stack/client';
import { API_PORT, WEB_ORIGIN } from './playwright.config';

export { expect, PASSWORD, PROJECT_A, PROJECT_B };
export const API = `http://localhost:${API_PORT}/api/v1`;

/** Answers that are errors by design in this system, which has no AI or converter service and two held migrations. */
const NOT_IN_THIS_SYSTEM = [/\/notifications\/mobile-devices/, /\/package-categories/, /\/tools\//, /\/ai\//, /\/assistant\//];

/**
 * Every test fails on a script error, a failed request or a server error (5xx) in any page it opens, even if the screen
 * looks right.
 * Each test is its own machine to the API (own address), so sign-in limits stay on without tests using up each other's.
 */
export const test = base.extend<{ faults: string[] }>({
  userAgent: async ({ userAgent }, use) => { await use(`${userAgent} client/10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`); },
  faults: [async ({ context }, use) => {
    const faults: string[] = [];
    context.on('weberror', (e) => faults.push(`script error: ${e.error().message}`));
    context.on('response', (r) => {
      if (r.status() >= 500 && !NOT_IN_THIS_SYSTEM.some((known) => known.test(r.url()))) faults.push(`${r.status()} ${r.request().method()} ${r.url()}`);
    });
    context.on('requestfailed', (r) => {
      const why = r.failure()?.errorText; // leaving a page aborts its open requests
      if (why !== 'net::ERR_ABORTED') faults.push(`${why} ${r.method()} ${r.url()}`);
    });
    await use(faults);
    expect(faults).toEqual([]);
  }, { auto: true }],
});

/** Starts already signed in, with the first-day tour behind them. The sign-in form itself is tested in auth.e2e.ts. */
export async function openAs(page: Page, email: string, path: string) {
  const res = await page.context().request.post(`${API}/auth/login`, { data: { email, password: PASSWORD }, headers: { origin: WEB_ORIGIN } });
  expect(res.status(), await res.text()).toBe(200);
  const { user } = (await res.json()).data;
  await page.context().addInitScript(([origin, u]) => { if (location.origin === origin) localStorage.setItem('eos.user', u); }, [WEB_ORIGIN, JSON.stringify({ ...user, onboardingCompleted: true })]);
  await page.goto(path);
}
