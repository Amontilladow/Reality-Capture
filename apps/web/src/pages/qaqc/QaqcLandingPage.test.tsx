import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import QaqcLandingPage from './QaqcLandingPage';
import * as projectsApi from '../../lib/api/projects.api';
import * as qaqcApi from '../../lib/api/qaqc-records.api';

vi.mock('../../lib/api/projects.api', () => ({ getProject: vi.fn() }));
vi.mock('../../lib/api/qaqc-records.api', () => ({ getQaqcSummary: vi.fn() }));

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/projects/p1/qaqc']}>
        <Routes>
          <Route path="/projects/:projectId/qaqc" element={<QaqcLandingPage />} />
          <Route path="/projects/:projectId/qaqc/wir" element={<div>WIR list</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('QaqcLandingPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows four record-type cards with zero counts before the summary loads', () => {
    vi.mocked(projectsApi.getProject).mockReturnValue(new Promise(() => {}));
    vi.mocked(qaqcApi.getQaqcSummary).mockReturnValue(new Promise(() => {}));
    renderPage();
    for (const label of ['NCR', 'SOR', 'WIR', 'MIR']) expect(screen.getByRole('heading', { name: label })).toBeInTheDocument();
    expect(screen.getByText('Material Inspection Request')).toBeInTheDocument();
    expect(screen.getAllByText('0 open')).toHaveLength(4);
    expect(screen.getAllByText('0 total')).toHaveLength(4);
    expect(screen.getByText('Project')).toBeInTheDocument();
  });

  it('fills counts from the summary and colours only open records red', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'Yamm Beach Villas' } as never);
    vi.mocked(qaqcApi.getQaqcSummary).mockResolvedValue({
      ncrTotal: 5, ncrOpen: 2, ncrClosed: 3,
      sorTotal: 1, sorOpen: 0, sorClosed: 1,
      wirTotal: 0, wirOpen: 0, wirClosed: 0,
      mirTotal: 4, mirOpen: 1, mirClosed: 3,
    } as never);
    renderPage();
    expect(await screen.findByText('Yamm Beach Villas')).toBeInTheDocument();
    expect(await screen.findByText('2 open')).toHaveClass('text-danger');
    expect(screen.getByText('5 total')).toBeInTheDocument();
    expect(screen.getByText('1 open')).toHaveClass('text-danger');
    expect(screen.getAllByText('0 open')[0]).not.toHaveClass('text-danger');
    expect(screen.getAllByText('3 closed')).toHaveLength(2);
    expect(qaqcApi.getQaqcSummary).toHaveBeenCalledWith('p1');
  });

  it('opens the record-type list when a card is clicked', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue({ id: 'p1', name: 'P' } as never);
    vi.mocked(qaqcApi.getQaqcSummary).mockResolvedValue(undefined as never);
    renderPage();
    fireEvent.click(screen.getByRole('heading', { name: 'WIR' }).closest('button')!);
    expect(await screen.findByText('WIR list')).toBeInTheDocument();
  });
});
