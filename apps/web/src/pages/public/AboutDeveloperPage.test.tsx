import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { emptyOwnerProfile, toPublicOwnerProfile } from '@engineeringos/types';

const api = vi.hoisted(() => ({ getPublicOwnerProfile: vi.fn(), publicOwnerProfileFileUrl: (k: string) => `/api/v1/public/owner-profile/${k}` }));
vi.mock('../../lib/api/owner-profile.api', () => api);
vi.mock('../../store/auth.store', () => ({ useAuthStore: (sel: (s: { accessToken: null }) => unknown) => sel({ accessToken: null }) }));

import AboutDeveloperPage from './AboutDeveloperPage';

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><AboutDeveloperPage /></MemoryRouter></QueryClientProvider>);
}

describe('AboutDeveloperPage (public, no sign-in)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('loads with no session and shows the published profile with its CV download', async () => {
    api.getPublicOwnerProfile.mockResolvedValue(toPublicOwnerProfile({ ...emptyOwnerProfile(), headline: 'Published' }, { hasPhoto: false, hasCv: true, publishedAt: '2026-12-27T00:00:00Z' }));
    renderIt();
    expect(await screen.findByText('Published')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download CV (PDF)' })).toHaveAttribute('href', '/api/v1/public/owner-profile/cv');
    expect(screen.queryByText(/Placeholder/)).toBeNull();
  });

  it('says the page is not available while it is unpublished (the API answers 404)', async () => {
    api.getPublicOwnerProfile.mockRejectedValue(new Error('404'));
    renderIt();
    expect(await screen.findByText('This page is not available')).toBeInTheDocument();
  });
});
