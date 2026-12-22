import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Project } from '@engineeringos/types';

vi.mock('../../lib/api/projects.api', () => ({ updateProject: vi.fn(), uploadProjectBranding: vi.fn() }));

import { updateProject, uploadProjectBranding } from '../../lib/api/projects.api';
import { EditProjectModal } from './EditProjectModal';

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const project = {
  id: 'p1', name: 'Yamm Beach Villas', code: 'YBV', status: 'active', phase: 'structure',
  description: 'Villas on piles', city: 'Abu Dhabi', startDate: '2026-11-30T00:00:00.000Z',
  clientName: 'Yamm', logoUrl: 'https://cdn/logo.png',
} as unknown as Project;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(updateProject).mockResolvedValue({} as never);
  vi.mocked(uploadProjectBranding).mockResolvedValue({} as never);
});

describe('EditProjectModal', () => {
  it('renders nothing without a project', () => {
    wrap(<EditProjectModal open onClose={vi.fn()} />);
    expect(screen.queryByText('Edit project')).not.toBeInTheDocument();
  });

  it('prefills from the project, trimming ISO dates to yyyy-mm-dd', async () => {
    wrap(<EditProjectModal open onClose={vi.fn()} project={project} />);
    await waitFor(() => expect(screen.getByLabelText('Project name')).toHaveValue('Yamm Beach Villas'));
    expect(screen.getByLabelText('Project code')).toHaveValue('YBV');
    expect(screen.getByLabelText('Start date')).toHaveValue('2026-11-30');
    expect(screen.getByLabelText('Expected end date')).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveTextContent('Active');
    expect(screen.getByRole('combobox', { name: 'Phase' })).toHaveTextContent('Structure');
    expect(screen.getByRole('img', { name: 'Project logo' })).toHaveAttribute('src', 'https://cdn/logo.png');
    expect(screen.getByText('Change logo')).toBeInTheDocument();
    expect(screen.getByText('Upload stamp')).toBeInTheDocument();
  });

  it('requires a project name', async () => {
    const user = userEvent.setup();
    wrap(<EditProjectModal open onClose={vi.fn()} project={project} />);
    const name = screen.getByLabelText('Project name');
    await waitFor(() => expect(name).toHaveValue('Yamm Beach Villas'));
    await user.clear(name);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Project name is required')).toBeInTheDocument();
    expect(updateProject).not.toHaveBeenCalled();
  });

  it('saves edited values, sending blanks as undefined, then closes', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    wrap(<EditProjectModal open onClose={onClose} project={project} />);
    await waitFor(() => expect(screen.getByLabelText('Project name')).toHaveValue('Yamm Beach Villas'));
    await user.clear(screen.getByLabelText('Project code'));
    await user.type(screen.getByLabelText('PMC'), 'Hill Intl');
    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'On hold' }));
    await user.click(screen.getByRole('combobox', { name: 'Phase' }));
    await user.click(await screen.findByRole('option', { name: 'Unspecified' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(updateProject).toHaveBeenCalledWith('p1', {
      name: 'Yamm Beach Villas', code: undefined, status: 'on_hold', phase: undefined, description: 'Villas on piles',
      location: undefined, country: undefined, city: 'Abu Dhabi', startDate: '2026-11-30', expectedEndDate: undefined,
      orgCode: undefined, clientName: 'Yamm', leadDesigner: undefined, consultantName: undefined, technicalAdvisor: undefined,
      pmcName: 'Hill Intl', mainContractor: undefined, subcontractor: undefined,
    });
  });

  it('shows the API error and stays open when the save fails', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    vi.mocked(updateProject).mockRejectedValue(new Error('Code already in use'));
    wrap(<EditProjectModal open onClose={onClose} project={project} />);
    await waitFor(() => expect(screen.getByLabelText('Project name')).toHaveValue('Yamm Beach Villas'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Code already in use')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('uploads the logo and stamp immediately on pick, and shows upload errors', async () => {
    vi.mocked(uploadProjectBranding).mockResolvedValueOnce({} as never).mockRejectedValueOnce(new Error('PNG or JPEG only'));
    wrap(<EditProjectModal open onClose={vi.fn()} project={project} />);
    const [logoInput, stampInput] = Array.from(document.body.querySelectorAll('input[type="file"]')) as HTMLInputElement[];
    const logo = new File(['l'], 'logo.png', { type: 'image/png' });
    const stamp = new File(['s'], 'stamp.gif', { type: 'image/gif' });
    fireEvent.change(logoInput, { target: { files: [logo] } });
    await waitFor(() => expect(uploadProjectBranding).toHaveBeenCalledWith('p1', logo, 'logo'));
    fireEvent.change(stampInput, { target: { files: [stamp] } });
    await waitFor(() => expect(uploadProjectBranding).toHaveBeenCalledWith('p1', stamp, 'stamp'));
    expect(await screen.findByText('PNG or JPEG only')).toBeInTheDocument();
    expect(updateProject).not.toHaveBeenCalled();
  });
});
