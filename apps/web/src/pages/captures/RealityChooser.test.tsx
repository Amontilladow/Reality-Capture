import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/render';
import { useAuthStore } from '../../store/auth.store';
import RealityChooser from './RealityChooser';

vi.mock('../../lib/api/projects.api', () => ({ createProject: vi.fn(), listProjects: () => Promise.resolve({ data: [{ id: 'p1', name: 'YBV', status: 'active', captureCount: '3' }] }) }));

const as = (companyRole: string) => useAuthStore.setState({ user: { id: 'u', companyRole } as never });
afterEach(() => useAuthStore.setState({ user: null }));

describe('Reality Capture project choice', () => {
  it("has the tool's banner and opens the chosen project's Reality Capture", async () => {
    as('super_admin');
    renderWithProviders(<RealityChooser />);
    expect(await screen.findByRole('link', { name: /YBV/ })).toHaveAttribute('href', '/projects/p1/reality');
    expect(screen.getByRole('img', { name: 'REALITY by M4OS' })).toHaveAttribute('src', '/lockups/reality.webp');
    expect(screen.getByRole('button', { name: /new project/i })).toBeInTheDocument();
  });

  it('offers creating a project to a super admin only', async () => {
    as('project_manager');
    renderWithProviders(<RealityChooser />);
    await screen.findByRole('link', { name: /YBV/ });
    expect(screen.queryByRole('button', { name: /new project/i })).toBeNull();
  });
});
