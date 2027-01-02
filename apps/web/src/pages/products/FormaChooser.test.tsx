import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../test/render';
import FormaChooser from './FormaChooser';
import { chosenProject } from './studio/docHooks';

vi.mock('../../lib/api/projects.api', () => ({ listProjects: () => Promise.resolve({ data: [{ id: 'p1', name: 'Tower A', status: 'active' }] }) }));

describe('FORMA project choice', () => {
  it('remembers the chosen project for the design tools, or none', async () => {
    const user = userEvent.setup();
    renderWithProviders(<FormaChooser />);
    const card = await screen.findByRole('link', { name: /Tower A/ });
    expect(card).toHaveAttribute('href', '/projects/products/forma/tools');
    await user.click(card);
    expect(chosenProject()).toBe('p1');
    await user.click(screen.getByRole('link', { name: 'Open without a project' }));
    expect(chosenProject()).toBe('');
  });
});
