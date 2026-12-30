import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { emptyOwnerProfile, toPublicOwnerProfile } from '@engineeringos/types';
import { PersonalSiteApp } from './PersonalSiteApp';
import { fetchPublishedProfile } from './published-profile';

const published = toPublicOwnerProfile({
  ...emptyOwnerProfile(), displayName: 'Test Person', headline: 'Test headline',
  personalSite: { seoTitle: 'Test Person | Engineer', seoDescription: 'A description', languages: ['English'] },
}, { hasPhoto: false, hasCv: false, publishedAt: '2026-12-27T00:00:00Z' });

describe('Personal website app (moe.m4os.com)', () => {
  it('shows a neutral page, marked noindex, while nothing is published', async () => {
    render(<MemoryRouter><PersonalSiteApp load={async () => null} /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'This profile is not available yet' })).toBeInTheDocument();
    // The robots tag is set in an effect, which can land just after the heading on a busy machine.
    await waitFor(() => expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex'));
  });

  it('renders the published profile and sets the page title, description, canonical and Person data', async () => {
    render(<MemoryRouter initialEntries={['/']}><PersonalSiteApp load={async () => published} /></MemoryRouter>);
    expect(await screen.findByRole('heading', { level: 1, name: 'Test Person' })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe('Test Person | Engineer'));
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('A description');
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://moe.m4os.com/');
    const ld = JSON.parse(document.getElementById('person-jsonld')!.textContent!);
    expect(ld['@type']).toBe('Person');
    expect(ld.name).toBe('Test Person');
  });

  it('answers an unknown path with a not-found page, not an app route', async () => {
    render(<MemoryRouter initialEntries={['/projects/future-updates']}><PersonalSiteApp load={async () => published} /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('reads only the public route, without cookies, and treats a 404 as unpublished', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 404 }));
    expect(await fetchPublishedProfile(fetchImpl as unknown as typeof fetch)).toBeNull();
    expect(fetchImpl).toHaveBeenCalledWith('/api/v1/public/owner-profile', expect.objectContaining({ credentials: 'omit' }));
  });
});
