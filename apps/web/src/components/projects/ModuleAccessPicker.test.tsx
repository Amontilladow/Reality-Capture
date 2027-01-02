import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { ModuleAccessPicker } from './ModuleAccessPicker';
import * as api from '../../lib/api/projects.api';
import { pick } from '../../test/pick';

const show = (slot: 'client' | 'pmc') => render(
  <QueryClientProvider client={new QueryClient()}><ModuleAccessPicker projectId="p" slot={slot} /></QueryClientProvider>,
);

describe('module access picker', () => {
  it('saves what was chosen for the company', async () => {
    const save = vi.spyOn(api, 'setModuleAccess').mockResolvedValue({} as never);
    show('pmc');
    await pick(userEvent, screen.getByRole('combobox', { name: 'PMC: Floor plans' }), 'Read');
    await userEvent.click(screen.getByRole('button', { name: 'Save access' }));
    expect(save).toHaveBeenCalledWith('p', 'pmc', { rfis: 'write', drawings: 'read' });
  });

  it('starts the client on no access', () => {
    show('client');
    expect(screen.getByRole('combobox', { name: 'Client: RFIs' })).toHaveTextContent('No access');
  });
});
