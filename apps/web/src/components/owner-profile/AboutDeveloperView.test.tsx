import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { emptyOwnerProfile, toPublicOwnerProfile } from '@engineeringos/types';
import { AboutDeveloperView } from './AboutDeveloperView';

const files = { hasPhoto: false, hasCv: false, publishedAt: null };

describe('AboutDeveloperView', () => {
  it('preview marks every missing personal fact as a placeholder and invents nothing', () => {
    const { container } = render(<AboutDeveloperView profile={toPublicOwnerProfile(emptyOwnerProfile(), files)} mode="preview" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Moe' })).toBeInTheDocument();
    expect(screen.getByText('Founder & Platform Owner')).toBeInTheDocument();
    expect(screen.getByText(/Placeholder: professional headline/)).toBeInTheDocument();
    expect(screen.getByText(/Placeholder: professional photograph/)).toBeInTheDocument();
    expect(screen.getByText(/add your employers, positions, dates/)).toBeInTheDocument();
    expect(container.querySelectorAll('[data-placeholder="true"]').length).toBeGreaterThan(8);
    // The spec's areas of expertise are shown as given.
    expect(screen.getByText('BIM Management and ISO 19650')).toBeInTheDocument();
  });

  it('public mode never shows a placeholder and leaves empty sections out', () => {
    const { container } = render(<AboutDeveloperView profile={toPublicOwnerProfile(emptyOwnerProfile(), files)} mode="public" />);
    expect(container.querySelectorAll('[data-placeholder="true"]')).toHaveLength(0);
    expect(screen.queryByText(/Placeholder/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Professional experience' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Contact' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Download CV/ })).toBeNull();
  });

  it('public mode shows what was published, with the CV download and safe external links', () => {
    const profile = toPublicOwnerProfile({
      ...emptyOwnerProfile(), headline: 'Test headline', linkedinUrl: 'https://www.linkedin.com/in/example',
      experience: [{ id: 'a', employer: 'Example Co', position: 'Example role', startDate: '2020', endDate: '', current: true, location: '', responsibilities: ['Did one thing'], achievements: [] }],
    }, { hasPhoto: true, hasCv: true, publishedAt: '2026-12-27T00:00:00Z' });
    render(<AboutDeveloperView profile={profile} mode="public" photoUrl="/api/v1/public/owner-profile/photo" cvUrl="/api/v1/public/owner-profile/cv" />);
    expect(screen.getByText('Test headline')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download CV (PDF)' })).toHaveAttribute('href', '/api/v1/public/owner-profile/cv');
    expect(screen.getByRole('img', { name: 'Photograph of Moe' })).toBeInTheDocument();
    expect(screen.getByText('2020 – Present')).toBeInTheDocument();
    for (const a of screen.getAllByRole('link', { name: /LinkedIn|Profile/ })) expect(a).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });
});
