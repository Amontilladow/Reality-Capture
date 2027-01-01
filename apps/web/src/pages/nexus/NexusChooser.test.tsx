import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/render';
import NexusChooser from './NexusChooser';

vi.mock('../../lib/api/projects.api', () => ({ listProjects: () => Promise.resolve({ data: [{ id: 'p1', name: 'Tower A', code: 'TA-01' }] }) }));

describe('NEXUS project choice', () => {
  it("opens the chosen project's NEXUS", async () => {
    renderWithProviders(<NexusChooser />);
    expect(await screen.findByRole('link', { name: /Tower A/ })).toHaveAttribute('href', '/projects/p1/nexus');
  });
});
