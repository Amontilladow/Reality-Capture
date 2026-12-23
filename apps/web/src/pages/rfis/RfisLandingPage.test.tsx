import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { renderWithProviders } from '../../test/render';
import { useAuthStore } from '../../store/auth.store';
import RfisLandingPage from './RfisLandingPage';
import { getMembers } from '../../lib/api/projects.api';

vi.mock('../../lib/api/projects.api', () => ({ getMembers: vi.fn() }));

function Where() {
  const loc = useLocation();
  return <div>At {loc.pathname}{loc.search}</div>;
}

function renderPage(route = '/projects/p1/rfis') {
  return renderWithProviders(<RfisLandingPage />, { route, path: '/projects/:projectId/rfis', extraRoutes: { '/projects/:projectId/rfis/:register': <Where /> } });
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: { id: 'u1' } as never });
});

describe('RfisLandingPage', () => {
  it('shows a holding message while members load', () => {
    vi.mocked(getMembers).mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText('Opening RFIs…')).toBeInTheDocument();
  });

  it('opens the main register for contractor staff and keeps the query string', async () => {
    vi.mocked(getMembers).mockResolvedValue([{ userId: 'u1', role: 'engineer' }] as never);
    renderPage('/projects/p1/rfis?new=1');
    expect(await screen.findByText('At /projects/p1/rfis/main?new=1')).toBeInTheDocument();
  });

  it('opens the subcontractor register for subcontractors', async () => {
    vi.mocked(getMembers).mockResolvedValue([{ userId: 'u1', role: 'subcontractor' }] as never);
    renderPage();
    expect(await screen.findByText('At /projects/p1/rfis/subcontractor')).toBeInTheDocument();
  });
});
