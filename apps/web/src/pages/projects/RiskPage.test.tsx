import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../test/render';
import RiskPage from './RiskPage';
import { getProject } from '../../lib/api/projects.api';

vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn() }));
vi.mock('../../components/risk/RiskIntelligenceSection', () => ({ RiskIntelligenceSection: ({ projectId }: { projectId: string }) => <div>Risk section for {projectId}</div> }));

beforeEach(() => vi.clearAllMocks());

describe('RiskPage', () => {
  it('shows the project breadcrumb, report tabs and the risk section', async () => {
    vi.mocked(getProject).mockResolvedValue({ id: 'p1', name: 'YBV' } as never);
    renderWithProviders(<RiskPage />, { route: '/projects/p1/risk', path: '/projects/:projectId/risk' });
    expect(screen.getByRole('heading', { name: 'Risk intelligence' })).toBeInTheDocument();
    expect(screen.getByText('Risk section for p1')).toBeInTheDocument();
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'YBV' })).toHaveAttribute('href', '/projects/p1');
    expect(screen.getByRole('link', { name: 'Risk' })).toHaveAttribute('href', '/projects/p1/risk');
    expect(screen.getByRole('link', { name: 'Progress' })).toHaveAttribute('href', '/projects/p1/progress-report');
  });
});
