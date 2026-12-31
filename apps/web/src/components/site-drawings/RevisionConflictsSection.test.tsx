import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RevisionConflictsSection } from './RevisionConflictsSection';

const api = vi.hoisted(() => ({ listRevisionConflicts: vi.fn(), resolveRevisionConflict: vi.fn(), getDocumentPermissions: vi.fn() }));
vi.mock('../../lib/api/site-drawings.api', () => api);

const conflict = {
  id: 'c1', projectId: 'p', drawingId: 'd', drawingNumber: 'ARC-001', drawingTitle: 'GA', revisionNumber: '04', status: 'OPEN', reason: 'x', createdAt: '2026-12-05T00:00:00Z',
  existing: { revisionId: 'r', sourceProvider: 'aconex', contentHash: 'aaaaaaaaaaaaaaaa', fileSizeBytes: 10, uploadedAt: '2026-12-01T00:00:00Z' },
  incoming: { sourceProvider: 'bim360', sourceFileId: 'f1', contentHash: 'bbbbbbbbbbbbbbbb', fileSizeBytes: 12, uploadedBy: null, importBatchId: null, hasStoredFile: true },
  resolvedBy: null, resolvedAt: null, resolutionNote: null, resolvedRevisionId: null,
};
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RevisionConflictsSection projectId="p" /></QueryClientProvider>);

describe('RevisionConflictsSection', () => {
  beforeEach(() => { api.listRevisionConflicts.mockReset(); api.resolveRevisionConflict.mockReset(); api.getDocumentPermissions.mockResolvedValue({ add: true, edit: true, editDetails: true, changeContractor: true, approve: true, delete: true }); });

  it('renders nothing when there are no open conflicts', async () => {
    api.listRevisionConflicts.mockResolvedValue([]);
    const { container } = wrap();
    await waitFor(() => expect(api.listRevisionConflicts).toHaveBeenCalled());
    expect(container.querySelector('[data-testid="revision-conflicts"]')).toBeNull();
  });

  it('shows both files and requires a reason before a decision can be recorded', async () => {
    api.listRevisionConflicts.mockResolvedValue([conflict]);
    wrap();
    expect(await screen.findByText(/Stored file/)).toBeTruthy();
    expect(screen.getByText(/Incoming file/)).toBeTruthy();
    const button = await screen.findByRole('button', { name: /record decision/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await userEvent.type(screen.getByLabelText(/reason for the decision/i), 'Transmittal T-77');
    expect(button.disabled).toBe(false);
  });

  it('shows both files, but no decision, to someone who may not approve', async () => {
    api.getDocumentPermissions.mockResolvedValue({ add: false, edit: false, editDetails: false, changeContractor: false, approve: false, delete: false });
    api.listRevisionConflicts.mockResolvedValue([conflict]);
    wrap();
    expect(await screen.findByText(/Stored file/)).toBeTruthy();
    expect(screen.getByText(/Waiting for someone who may approve/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /record decision/i })).toBeNull();
  });

  it('asks the reviewer for the revision number instead of inventing one', async () => {
    api.listRevisionConflicts.mockResolvedValue([conflict]);
    api.resolveRevisionConflict.mockResolvedValue({ ...conflict, status: 'ACCEPTED_AS_REVISION' });
    wrap();
    await userEvent.click(await screen.findByLabelText(/store the incoming file as its own revision/i));
    await userEvent.type(screen.getByLabelText(/reason for the decision/i), 'Reissue');
    const button = await screen.findByRole('button', { name: /record decision/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true); // no label yet
    await userEvent.type(screen.getByLabelText(/revision number for the incoming file/i), '05');
    await userEvent.click(button);
    await waitFor(() => expect(api.resolveRevisionConflict).toHaveBeenCalled());
    expect(api.resolveRevisionConflict.mock.calls[0].slice(0, 3)).toEqual(['p', 'c1', { action: 'ACCEPT_AS_REVISION', note: 'Reissue', revisionNumber: '05' }]);
  });
});
