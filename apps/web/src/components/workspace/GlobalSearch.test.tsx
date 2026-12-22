import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const api = vi.hoisted(() => ({ searchEverything: vi.fn() }));
vi.mock('../../lib/api/workspace.api', () => api);
import { GlobalSearch } from './GlobalSearch';
import { openGlobalSearch } from '../../lib/global-search';

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}{l.search}</div>; }

function renderIt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/']}>
        <GlobalSearch />
        <Routes><Route path="*" element={<Where />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const results = [
  { type: 'rfi', id: 'r1', projectId: 'p1', projectName: 'Yamm Villas', reference: 'RFI-012', title: 'Slab sleeve', status: null, recordType: null },
  { type: 'user', id: 'u1', projectId: null, projectName: null, reference: 'sara@x.com', title: 'Sara Ali', status: null, recordType: null },
  { type: 'saved', id: 'i9', projectId: 'p1', projectName: 'Yamm Villas', reference: 'ISS-1', title: 'Pinned issue', status: null, recordType: 'issue' },
  { type: 'drawing', id: 'd1', projectId: null, projectName: null, reference: null, title: 'No project drawing', status: null, recordType: null },
];

describe('GlobalSearch', () => {
  beforeEach(() => { vi.clearAllMocks(); api.searchEverything.mockResolvedValue({ query: 'sl', results }); });

  it('is hidden until Ctrl+K or the open event', () => {
    renderIt();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument();
    expect(screen.getByText('Type at least two letters.')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => openGlobalSearch());
    expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument();
  });

  it('does not search for one letter', async () => {
    renderIt();
    act(() => openGlobalSearch());
    await userEvent.type(screen.getByRole('combobox'), 's');
    await new Promise((r) => setTimeout(r, 250));
    expect(api.searchEverything).not.toHaveBeenCalled();
  });

  it('searches after a pause and lists only results that have a link', async () => {
    renderIt();
    act(() => openGlobalSearch());
    await userEvent.type(screen.getByRole('combobox'), '  sl ');
    const options = await screen.findAllByRole('option');
    expect(api.searchEverything).toHaveBeenCalledWith('sl');
    expect(options).toHaveLength(3);
    expect(options[0]).toHaveTextContent('RFI-012 · Slab sleeve');
    expect(options[0]).toHaveTextContent('Yamm Villas');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[1]).toHaveTextContent('Person');
    expect(options[1]).toHaveTextContent('sara@x.com');
    expect(options[2]).toHaveTextContent('Issue');
    expect(options[2]).toHaveTextContent('Saved');
    expect(options[2]).not.toHaveTextContent('ISS-1');
    expect(screen.queryByText('No project drawing')).not.toBeInTheDocument();
  });

  it('moves with arrow keys and opens the active result with Enter', async () => {
    renderIt();
    act(() => openGlobalSearch());
    const input = screen.getByRole('combobox');
    await userEvent.type(input, 'sl');
    await screen.findAllByRole('option');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).toHaveAttribute('aria-activedescendant', 'gs-2');
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByTestId('where')).toHaveTextContent('/projects/messages');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('clicking a result navigates to its record', async () => {
    renderIt();
    act(() => openGlobalSearch());
    await userEvent.type(screen.getByRole('combobox'), 'sl');
    await userEvent.click((await screen.findAllByRole('option'))[2]);
    expect(screen.getByTestId('where')).toHaveTextContent('/projects/p1/issues?issueId=i9');
  });

  it('says when nothing matches and when search fails', async () => {
    api.searchEverything.mockResolvedValueOnce({ query: 'zz', results: [] });
    renderIt();
    act(() => openGlobalSearch());
    await userEvent.type(screen.getByRole('combobox'), 'zz');
    expect(await screen.findByText('No matches for “zz”.')).toBeInTheDocument();
    api.searchEverything.mockRejectedValueOnce(new Error('down'));
    await userEvent.type(screen.getByRole('combobox'), 'q');
    expect(await screen.findByText('Search failed. Try again.')).toBeInTheDocument();
    await waitFor(() => expect(api.searchEverything).toHaveBeenCalledWith('zzq'));
  });

  // Projects Documents Hub, Phase 4: drawings and the other categories are found, labelled apart and open on the record.
  it('labels a method statement as a document and opens it on its own tab; a drawing opens on the drawing', async () => {
    api.searchEverything.mockResolvedValueOnce({ query: 'ms', results: [
      { type: 'drawing', id: 'd2', projectId: 'p1', projectName: 'Yamm Villas', reference: 'A-101', title: 'GF plan', status: null, recordType: 'SITE_DRAWING' },
      { type: 'drawing', id: 'm1', projectId: 'p1', projectName: 'Yamm Villas', reference: 'MS-01', title: 'Excavation', status: null, recordType: 'METHOD_STATEMENT' },
    ] });
    renderIt();
    act(() => openGlobalSearch());
    await userEvent.type(screen.getByRole('combobox'), 'ms');
    const options = await screen.findAllByRole('option');
    expect(options[0]).toHaveTextContent('Drawing');
    expect(options[1]).toHaveTextContent('Document');
    await userEvent.click(options[1]);
    expect(screen.getByTestId('where')).toHaveTextContent('/projects/p1/site-drawings?category=METHOD_STATEMENT&drawing=m1');
  });
});

