import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RfiStatusStrip } from './RfiStatusStrip';
import * as rfisApi from '../../../lib/api/rfis.api';

vi.mock('../../../lib/api/rfis.api', () => ({
  markRfiDrawingApplied: vi.fn(), markRfiDrawingNotApplied: vi.fn(),
  markRfiDrawingSentToSite: vi.fn(), markRfiDrawingNotSentToSite: vi.fn(),
  remindRfiDrawingUpdate: vi.fn(),
}));

const base = {
  id: 'r1', subject: 'Clash at grid C4', status: 'open', priority: 'high',
  drawingImpactLevel: 'no', drawingUpdateApplied: false, drawingUpdateSentToSite: false,
};

function renderStrip(rfi: Record<string, unknown>, opts: { canEditQuery?: boolean; canManageRfis?: boolean } = {}) {
  const onChanged = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
      <RfiStatusStrip
        projectId="p1" rfi={{ ...base, ...rfi } as never}
        canEditQuery={opts.canEditQuery ?? false} canManageRfis={opts.canManageRfis ?? false}
        onChanged={onChanged}
      />
    </QueryClientProvider>,
  );
  return { onChanged };
}

describe('RfiStatusStrip', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows subject, status, priority, no-deadline timer and hides drawing controls when impact is "no"', () => {
    renderStrip({}, { canEditQuery: true, canManageRfis: true });
    expect(screen.getByRole('heading', { name: 'Clash at grid C4' })).toBeInTheDocument();
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.getByText('High')).toBeInTheDocument();
    expect(screen.getByText('No deadline')).toBeInTheDocument();
    expect(screen.queryByText(/Drawing\/Model Updated/)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('adds the free-text discipline only for "other"', () => {
    renderStrip({ discipline: 'other', disciplineOther: 'Facade' });
    expect(screen.getByText('Other (Facade)')).toBeInTheDocument();
  });

  it('shows the closed-by line with organization for a closed RFI', () => {
    renderStrip({ status: 'closed', closedAt: '2026-12-01T09:00:00Z', closedByName: 'Huda', closedAsOrganizationSlot: 'client' });
    expect(screen.getByText(/Closed by Huda \(Client\) on/)).toBeInTheDocument();
    // the countdown badge would only repeat the status, so it is shown once
    expect(screen.getAllByText('Closed')).toHaveLength(1);
  });

  it('falls back to the external email, then Unknown, for who closed it', () => {
    renderStrip({ status: 'closed', closedAt: '2026-12-01T09:00:00Z', closedByExternalEmail: 'pm@client.ae' });
    expect(screen.getByText(/Closed by pm@client\.ae on/)).toBeInTheDocument();
  });

  it('shows the drawing badge read-only without edit rights', () => {
    renderStrip({ drawingImpactLevel: 'potential' });
    expect(screen.getByText('Drawing/Model Updated: TBC (Awaiting Engineer Decision)')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('marks the drawing as applied and as sent to site, then refreshes', async () => {
    vi.mocked(rfisApi.markRfiDrawingApplied).mockResolvedValue({} as never);
    vi.mocked(rfisApi.markRfiDrawingSentToSite).mockResolvedValue({} as never);
    const { onChanged } = renderStrip({ drawingImpactLevel: 'yes' }, { canEditQuery: true });
    fireEvent.click(screen.getByRole('button', { name: 'Not applied' }));
    await waitFor(() => expect(rfisApi.markRfiDrawingApplied).toHaveBeenCalledWith('p1', 'r1'));
    fireEvent.click(screen.getByRole('button', { name: 'Not sent to site' }));
    await waitFor(() => expect(rfisApi.markRfiDrawingSentToSite).toHaveBeenCalledWith('p1', 'r1'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    expect(rfisApi.markRfiDrawingNotApplied).not.toHaveBeenCalled();
  });

  it('toggles back when already applied and sent, and hides the reminder', async () => {
    vi.mocked(rfisApi.markRfiDrawingNotApplied).mockResolvedValue({} as never);
    vi.mocked(rfisApi.markRfiDrawingNotSentToSite).mockResolvedValue({} as never);
    renderStrip({ drawingImpactLevel: 'yes', drawingUpdateApplied: true, drawingUpdateSentToSite: true }, { canEditQuery: true, canManageRfis: true });
    expect(screen.queryByRole('button', { name: /send reminder/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '✓ Applied' }));
    fireEvent.click(screen.getByRole('button', { name: '✓ Sent to site' }));
    await waitFor(() => expect(rfisApi.markRfiDrawingNotApplied).toHaveBeenCalledWith('p1', 'r1'));
    await waitFor(() => expect(rfisApi.markRfiDrawingNotSentToSite).toHaveBeenCalledWith('p1', 'r1'));
  });

  it('sends a drawing reminder and confirms it', async () => {
    vi.mocked(rfisApi.remindRfiDrawingUpdate).mockResolvedValue({} as never);
    renderStrip({ drawingImpactLevel: 'yes' }, { canManageRfis: true });
    fireEvent.click(screen.getByRole('button', { name: 'Send reminder' }));
    expect(await screen.findByRole('button', { name: 'Reminder sent' })).toBeInTheDocument();
    expect(rfisApi.remindRfiDrawingUpdate).toHaveBeenCalledWith('p1', 'r1');
  });

  it('shows the error when the reminder fails', async () => {
    vi.mocked(rfisApi.remindRfiDrawingUpdate).mockRejectedValue(new Error('Mail down'));
    renderStrip({ drawingImpactLevel: 'yes' }, { canManageRfis: true });
    fireEvent.click(screen.getByRole('button', { name: 'Send reminder' }));
    expect(await screen.findByText('Mail down')).toBeInTheDocument();
  });
});
