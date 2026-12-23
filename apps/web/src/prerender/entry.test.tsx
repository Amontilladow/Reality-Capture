import { describe, expect, it } from 'vitest';
import { renderMarketingPage, OUTLET, buildRobotsTxt } from './entry';

describe('prerender entry', () => {
  it('renders a registered marketing page to static HTML', () => {
    const html = renderMarketingPage('/product/reality-capture');
    expect(html.length).toBeGreaterThan(100);
    expect(html).toMatch(/<h1[\s>]/);
    expect(html).not.toContain('<script');
  });

  it('refuses a path with no registered page', () => {
    expect(() => renderMarketingPage('/projects/p1')).toThrow('No marketing component registered for /projects/p1');
  });

  it('re-exports the SEO helpers the prerender script uses', () => {
    expect(OUTLET).toBe('<!--SSR_OUTLET-->');
    expect(typeof buildRobotsTxt).toBe('function');
  });
});
