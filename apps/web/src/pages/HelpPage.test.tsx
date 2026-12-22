import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, configure } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { forwardRef } from 'react';
import HelpPage from './HelpPage';
import { ALL_HELP_ARTICLES, HELP_CATEGORIES, HELP_CATEGORY_LABELS, getArticlesByCategory } from '../content/help';
import { ROLE_GUIDE_SLUGS } from '../content/help/role-guides';
import { useAuthStore } from '../store/auth.store';
import { setOnboardingCompleted } from '../lib/api/users.api';

configure({ asyncUtilTimeout: 8000 });

vi.mock('../lib/api/users.api', () => ({ setOnboardingCompleted: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../components/help/HelpVideoPlayer', () => ({ HelpVideoPlayer: forwardRef(() => <div>walkthrough video</div>) }));

function Loc() {
  const l = useLocation();
  return <div data-testid="loc">{l.search}</div>;
}

function renderPage(url = '/help') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes><Route path="/help" element={<><HelpPage /><Loc /></>} /></Routes>
    </MemoryRouter>,
  );
}

describe('HelpPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAuthStore.setState({ user: { id: 'u1', companyRole: 'civil_engineer', onboardingCompleted: true } as never, accessToken: 't', isHydrated: true });
  });

  it('lands on the Learning Center home with the video, path progress and topic counts', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Welcome to Reality Capture' })).toBeInTheDocument();
    expect(screen.getByText('walkthrough video')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/^0 of \d+ complete$/);
    expect(screen.getByText(`${ALL_HELP_ARTICLES.length} tutorials in total.`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Learning Center home' })).toHaveAttribute('aria-current', 'true');
  });

  it('opens a category from the side nav and lists its articles', () => {
    renderPage();
    const cat = HELP_CATEGORIES.find((c) => getArticlesByCategory(c).length > 0)!;
    const nav = screen.getByRole('navigation', { name: 'Help categories' });
    fireEvent.click(Array.from(nav.querySelectorAll('button')).find((b) => b.textContent === HELP_CATEGORY_LABELS[cat])!);
    expect(screen.getByRole('heading', { level: 1, name: HELP_CATEGORY_LABELS[cat] })).toBeInTheDocument();
    expect(screen.getByTestId('loc')).toHaveTextContent(`?category=${cat}`);
    expect(screen.getAllByText(getArticlesByCategory(cat)[0].title).length).toBeGreaterThan(0);
  });

  it('ignores an unknown category in the URL and stays on the landing view', () => {
    renderPage('/help?category=not-a-real-category');
    expect(screen.getByRole('heading', { name: 'Welcome to Reality Capture' })).toBeInTheDocument();
  });

  it('opens an article from the URL and records it as recently viewed', async () => {
    const article = ALL_HELP_ARTICLES[0];
    const { unmount } = renderPage(`/help?article=${article.slug}`);
    expect(screen.queryByRole('heading', { name: 'Welcome to Reality Capture' })).toBeNull();
    expect(screen.getAllByText(article.title).length).toBeGreaterThan(0);
    unmount();
    renderPage();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Recently viewed' })).toBeInTheDocument());
  });

  it('searches articles and reports when nothing matches', () => {
    renderPage();
    const search = screen.getByRole('searchbox', { name: 'Search the Learning Center' });
    fireEvent.change(search, { target: { value: 'RFI' } });
    expect(screen.getByRole('status')).toHaveTextContent(/\d+ results? for "RFI"/);
    fireEvent.change(search, { target: { value: 'zzqqxxnotaword' } });
    expect(screen.getByText('No tutorials matched "zzqqxxnotaword".')).toBeInTheDocument();
  });

  it('shows the role guide for the signed-in role', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /For My Role/ }));
    expect(screen.getByRole('heading', { name: /^Guide for / })).toBeInTheDocument();
    const slugs = ROLE_GUIDE_SLUGS.civil_engineer;
    if (slugs.length === 0) expect(screen.getByText(/No role-specific guide is available yet/)).toBeInTheDocument();
    else expect(screen.getByRole('button', { name: /For My Role/ })).toHaveAttribute('aria-current', 'true');
  });

  it('restarts the onboarding tour locally and on the server', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Restart onboarding tour' }));
    expect(useAuthStore.getState().user?.onboardingCompleted).toBe(false);
    expect(setOnboardingCompleted).toHaveBeenCalledWith('u1', false);
  });

  it('hides role and onboarding controls when nobody is signed in', () => {
    useAuthStore.setState({ user: null });
    renderPage();
    expect(screen.queryByRole('button', { name: /For My Role/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Restart onboarding tour' })).toBeNull();
  });
});
