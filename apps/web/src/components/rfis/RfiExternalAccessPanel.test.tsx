import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RfiExternalAccessPanel } from './RfiExternalAccessPanel';
import * as api from '../../lib/api/rfi-external-access.api';
import type { ProjectOrganization } from '../../lib/api/projects.api';

vi.mock('../../lib/api/rfi-external-access.api', () => ({
  listRfiExternalAccess: vi.fn(),
  generateRfiExternalAccess: vi.fn(),
  revokeRfiExternalAccess: vi.fn(),
}));

const future = new Date(Date.now() + 86_400_000).toISOString();
const past = new Date(Date.now() - 86_400_000).toISOString();
const link = (id: string, extra: Record<string, unknown>) => ({
  id, organizationSlot: 'ldc', action: 'respond', recipientEmail: `${id}@x.co`, expiresAt: future, revokedAt: null, ...extra,
});

function renderPanel(organizations: ProjectOrganization[] = []) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RfiExternalAccessPanel projectId="p1" rfiId="r1" organizations={organizations} />
    </QueryClientProvider>,
  );
}

describe('RfiExternalAccessPanel', () => {
  beforeEach(() => {
    vi.mocked(api.listRfiExternalAccess).mockReset().mockResolvedValue([]);
    vi.mocked(api.generateRfiExternalAccess).mockReset();
    vi.mocked(api.revokeRfiExternalAccess).mockReset().mockResolvedValue({ message: 'ok' });
  });

  it('needs a recipient email before generating', async () => {
    renderPanel();
    await screen.findByText(/no external access links generated yet/i);
    expect(screen.getByRole('button', { name: /generate link/i })).toBeDisabled();
  });

  it('generates a respond link for the lead design consultant and shows it for copying', async () => {
    vi.mocked(api.generateRfiExternalAccess).mockResolvedValue({ externalUrl: 'https://app/rfi/external/tok' } as never);
    renderPanel();
    fireEvent.change(screen.getByPlaceholderText('name@company.com'), { target: { value: '  ldc@firm.co ' } });
    fireEvent.change(screen.getByPlaceholderText('Jane Doe'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /generate link/i }));

    expect(await screen.findByDisplayValue('https://app/rfi/external/tok')).toBeInTheDocument();
    expect(api.generateRfiExternalAccess).toHaveBeenCalledWith('p1', 'r1', {
      organizationSlot: 'ldc', action: 'respond', recipientEmail: 'ldc@firm.co', recipientName: undefined,
    });
    expect(screen.getByText(/no email is sent automatically/i)).toBeInTheDocument();
  });

  it('offers revoke only on active links', async () => {
    vi.mocked(api.listRfiExternalAccess).mockResolvedValue([
      link('active', {}), link('revoked', { revokedAt: past }), link('expired', { expiresAt: past }),
    ] as never);
    renderPanel();

    const row = (email: string) => screen.getByText(email).parentElement as HTMLElement;
    await screen.findByText('active@x.co');
    expect(within(row('active@x.co')).getByText('Active')).toBeInTheDocument();
    expect(within(row('revoked@x.co')).getByText('Revoked')).toBeInTheDocument();
    expect(within(row('expired@x.co')).getByText('Expired')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Revoke' })).toHaveLength(1);

    fireEvent.click(within(row('active@x.co')).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(api.revokeRfiExternalAccess).toHaveBeenCalledWith('p1', 'r1', 'active'));
  });
});
