import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { emptyOwnerProfile, toPublicOwnerProfile } from '@engineeringos/types';
import { PersonalSiteView, type RenderLink } from './PersonalSiteView';
import { PERSONAL_SITE_PAGES, isEmptyDraft, pageForPath, previewDataFromDraft } from './personal-site-data';

const link: RenderLink = (page, children, className) => <a href={`#${page}`} className={className}>{children}</a>;

const content = {
  ...emptyOwnerProfile(),
  displayName: 'Test Person',
  headline: 'Test headline',
  experience: [{ id: 'a', employer: 'Example Co', position: 'Example role', startDate: 'Jan 2020', endDate: '', current: true, location: 'Dubai', responsibilities: ['Did one thing'], achievements: [] }],
  personalSite: {
    executiveSummary: 'Summary text',
    keyFacts: [{ label: 'Career since', value: '2008' }],
    m4osDelivered: [{ title: 'Reality capture', text: 'Built' }],
    m4osPlanned: [{ title: 'Future thing', text: 'Planned' }],
    portfolio: [
      { id: 'p1', title: 'Authorised project', authorised: true },
      { id: 'p2', title: 'Confidential project', authorised: false },
    ],
  },
};

describe('Personal website view', () => {
  it('preview shows placeholders and held-back portfolio items with a hidden mark', () => {
    const data = previewDataFromDraft(content, { hasPhoto: false, hasCv: false });
    const { container, rerender } = render(<PersonalSiteView data={data} mode="preview" page="home" renderLink={link} />);
    expect(container.querySelectorAll('[data-placeholder="true"]').length).toBeGreaterThan(3);
    rerender(<PersonalSiteView data={data} mode="preview" page="portfolio" renderLink={link} />);
    expect(screen.getByText('Confidential project')).toBeInTheDocument();
    expect(screen.getByText('Hidden on the public site')).toBeInTheDocument();
  });

  it('public mode never shows a placeholder or an unauthorised portfolio item', () => {
    const data = toPublicOwnerProfile(content, { hasPhoto: false, hasCv: false, publishedAt: null });
    for (const p of PERSONAL_SITE_PAGES) {
      const { container, unmount } = render(<PersonalSiteView data={data} mode="public" page={p.key} renderLink={link} />);
      expect(container.querySelectorAll('[data-placeholder="true"]')).toHaveLength(0);
      expect(screen.queryByText(/Placeholder/)).toBeNull();
      expect(screen.queryByText('Confidential project')).toBeNull();
      expect(screen.queryByText('Hidden on the public site')).toBeNull();
      unmount();
    }
  });

  it('keeps delivered and planned M4OS capabilities apart', () => {
    const data = toPublicOwnerProfile(content, { hasPhoto: false, hasCv: false, publishedAt: null });
    render(<PersonalSiteView data={data} mode="public" page="m4os" renderLink={link} />);
    expect(screen.getByRole('heading', { name: 'Built and in use' })).toBeInTheDocument();
    expect(screen.getByText('Delivered')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Planned' })).toBeInTheDocument();
    expect(screen.getByText('Not yet available')).toBeInTheDocument();
  });

  it('has no owner or app link on any public page; its one way into M4OS is the ordinary sign-in page', () => {
    const data = toPublicOwnerProfile({ ...content, productUrl: 'https://www.m4os.com' }, { hasPhoto: false, hasCv: true, publishedAt: null });
    for (const p of PERSONAL_SITE_PAGES) {
      const { container, unmount } = render(<PersonalSiteView data={data} mode="public" page={p.key} renderLink={link} cvUrl="/api/v1/public/owner-profile/cv" />);
      const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
      expect(hrefs.filter((h) => /login/.test(h))).toEqual(['https://www.m4os.com/login']);
      expect(hrefs.some((h) => /projects|future-updates|platform/.test(h))).toBe(false);
      expect(container.textContent).not.toMatch(/edit profile|publish/i);
      unmount();
    }
  });

  it('shows the experience timeline with a current role', () => {
    const data = toPublicOwnerProfile(content, { hasPhoto: false, hasCv: false, publishedAt: null });
    render(<PersonalSiteView data={data} mode="public" page="experience" renderLink={link} />);
    expect(screen.getByRole('heading', { name: 'Example role' })).toBeInTheDocument();
    expect(screen.getByText(/Jan 2020/)).toHaveTextContent('Jan 2020 – Present');
  });

  it('maps paths to pages and spots an empty draft', () => {
    expect(pageForPath('/')).toBe('home');
    expect(pageForPath('/experience/')).toBe('experience');
    expect(pageForPath('/projects')).toBeNull();
    expect(isEmptyDraft(emptyOwnerProfile())).toBe(true);
    expect(isEmptyDraft(content)).toBe(false);
  });
});

describe('personal site build', () => {
  it('writes a folder copy of index.html for every page except the profile, so direct links open', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const config = readFileSync(resolve(__dirname, '../../../vite.personal.config.ts'), 'utf8');
    const listed = config.match(/PERSONAL_SITE_PAGE_FOLDERS = \[([^\]]*)\]/)?.[1] ?? '';
    const folders = [...listed.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    const pages = PERSONAL_SITE_PAGES.filter((p) => p.path !== '/').map((p) => p.path.slice(1)).sort();
    expect(folders).toEqual(pages);
  });
});
