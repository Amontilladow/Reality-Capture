import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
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
    expect(container.querySelectorAll('[data-placeholder="true"]').length).toBeGreaterThan(1);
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

  it('a project card shows its own picture, or a line drawing where it has none; the second photo sits beside How I work', () => {
    const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const data = toPublicOwnerProfile({ ...content, profile: [{ topic: 'Engineering management', text: 'How' }], personalSite: { ...content.personalSite, secondPhotoId: C,
      portfolio: [{ id: 'p1', title: 'With picture', imageId: A, authorised: true }, { id: 'p3', title: 'Without picture', authorised: true }] } },
    { hasPhoto: false, hasCv: false, publishedAt: null });
    const { container } = render(<PersonalSiteView data={data} mode="public" page="home" renderLink={link} imageUrl={(id) => `https://pics.test/${id}`} />);
    expect(screen.getByRole('img', { name: 'With picture' })).toHaveAttribute('src', `https://pics.test/${A}`);
    expect(screen.queryByRole('img', { name: 'Without picture' })).toBeNull();
    expect(container.querySelectorAll('.ps-draw').length).toBe(1);
    expect(screen.getByRole('img', { name: 'Test Person at work' })).toHaveAttribute('src', `https://pics.test/${C}`);
  });

  it('the Contact page form sends the message, shows no email address, and offers LinkedIn', async () => {
    const data = toPublicOwnerProfile({ ...content, linkedinUrl: 'https://www.linkedin.com/in/test' }, { hasPhoto: false, hasCv: false, publishedAt: null });
    const send = vi.fn().mockResolvedValue(undefined);
    const { container } = render(<PersonalSiteView data={data} mode="public" page="contact" renderLink={link} sendMessage={send} />);
    expect(container.textContent).not.toMatch(/@/);
    expect(screen.getByRole('link', { name: 'Message me on LinkedIn' })).toHaveAttribute('href', 'https://www.linkedin.com/in/test');
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Visitor' } });
    fireEvent.change(screen.getByLabelText('Your email'), { target: { value: 'v@example.com' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello there' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ name: 'Visitor', email: 'v@example.com', message: 'Hello there', website: '' })));
    expect(await screen.findByText('Thank you, your message is on its way.')).toBeInTheDocument();
  });

  it('shows the server reason when a message cannot be sent', async () => {
    const data = toPublicOwnerProfile(content, { hasPhoto: false, hasCv: false, publishedAt: null });
    const send = vi.fn().mockRejectedValue(new Error('Please try again later.'));
    render(<PersonalSiteView data={data} mode="public" page="contact" renderLink={link} sendMessage={send} />);
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Visitor' } });
    fireEvent.change(screen.getByLabelText('Your email'), { target: { value: 'v@example.com' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello there' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please try again later.');
  });

  it('shows no project years on any page (owner, 30 Dec 2026: the years are not accurate)', () => {
    const data = toPublicOwnerProfile({ ...content, personalSite: { ...content.personalSite, portfolio: [{ id: 'p1', title: 'Dated project', location: 'Dubai', period: '2014–2021', authorised: true }] } },
      { hasPhoto: false, hasCv: false, publishedAt: null });
    for (const page of ['home', 'portfolio'] as const) {
      const { container, unmount } = render(<PersonalSiteView data={data} mode="public" page={page} renderLink={link} />);
      expect(container.textContent).toContain('Dated project');
      expect(container.textContent).not.toContain('2014');
      unmount();
    }
  });

  it('keeps delivered and planned M4OS capabilities apart', () => {
    const data = toPublicOwnerProfile(content, { hasPhoto: false, hasCv: false, publishedAt: null });
    render(<PersonalSiteView data={data} mode="public" page="m4os" renderLink={link} />);
    expect(screen.getByRole('heading', { name: 'In use today' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Coming next' })).toBeInTheDocument();
  });

  it('has no owner or app link on any public page; its one way into M4OS is the ordinary sign-in page', () => {
    const data = toPublicOwnerProfile({ ...content, productUrl: 'https://www.m4os.com' }, { hasPhoto: false, hasCv: true, publishedAt: null });
    for (const p of PERSONAL_SITE_PAGES) {
      const { container, unmount } = render(<PersonalSiteView data={data} mode="public" page={p.key} renderLink={link} />);
      const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
      const logins = hrefs.filter((h) => /login/.test(h));
      expect(logins.length).toBeGreaterThan(0);
      expect(new Set(logins)).toEqual(new Set(['https://www.m4os.com/login']));
      expect(hrefs.some((h) => /projects|future-updates|platform/.test(h))).toBe(false);
      expect(container.textContent).not.toMatch(/edit profile|publish/i);
      // No CV download on the personal site, even when a CV is uploaded for www.m4os.com/about.
      expect(container.textContent).not.toMatch(/download cv/i);
      expect(hrefs.some((h) => /\/cv$/.test(h))).toBe(false);
      unmount();
    }
  });

  it('shows the experience timeline with a current role', () => {
    const data = toPublicOwnerProfile(content, { hasPhoto: false, hasCv: false, publishedAt: null });
    render(<PersonalSiteView data={data} mode="public" page="experience" renderLink={link} />);
    expect(screen.getByRole('heading', { name: 'Example role' })).toBeInTheDocument();
    expect(screen.getByText(/Jan 2020/)).toHaveTextContent('Jan 2020 – Present');
  });

  it('shows the real key figure in the page, and the count-up never goes below 0 or past the end', async () => {
    const { countProgress } = await import('./personal-site-motion');
    expect(countProgress(-16)).toBe(0);
    expect(countProgress(0)).toBe(0);
    expect(countProgress(5000)).toBe(1);
    const data = toPublicOwnerProfile({ ...content, personalSite: { ...content.personalSite, keyFacts: [{ label: 'In the industry', value: '19+ years' }] } }, { hasPhoto: false, hasCv: false, publishedAt: null });
    const { container } = render(<PersonalSiteView data={data} mode="public" page="home" renderLink={link} />);
    expect(container.querySelector('[data-count]')?.textContent).toBe('19');
    expect(screen.getByText('19+ years', { selector: '.sr-only' })).toBeInTheDocument();
  });

  it('has a phone menu that opens, lists every page and closes', () => {
    const data = toPublicOwnerProfile(content, { hasPhoto: false, hasCv: false, publishedAt: null });
    const { container } = render(<PersonalSiteView data={data} mode="public" page="experience" renderLink={link} />);
    const open = screen.getByRole('button', { name: 'Menu' });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(open);
    expect(container.querySelector('#ps-menu')).toHaveClass('is-open');
    expect(container.querySelectorAll('#ps-menu a.ps-menu-link').length).toBeGreaterThan(2);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(container.querySelector('#ps-menu')).not.toHaveClass('is-open');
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
