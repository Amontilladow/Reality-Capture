import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { notificationRoute, isProjectlessResource } from '@engineeringos/types';
import type { DemoRequest } from '../../lib/api/website-admin.api';

const api = vi.hoisted(() => ({
  listDemoRequests: vi.fn(), updateDemoRequest: vi.fn(), listIncidents: vi.fn(), createIncident: vi.fn(),
  addIncidentUpdate: vi.fn(), deleteIncident: vi.fn(),
}));
const pub = vi.hoisted(() => ({ fetchStatus: vi.fn() }));
vi.mock('../../lib/api/website-admin.api', () => api);
vi.mock('../../lib/api/public-site.api', () => pub);
vi.mock('../../lib/api/client', () => ({ apiErrorMessage: () => 'Not found.' }));

import WebsiteAdminPage from './WebsiteAdminPage';
import { pick } from '../../test/pick';

const demo = (o: Partial<DemoRequest>): DemoRequest => ({
  id: 'd1', name: 'Sara Ahmed', email: 'sara@example.com', company: 'Gulf Builders', jobTitle: 'Project Manager',
  companySize: '51-200', country: 'United Arab Emirates', phone: '050 123 4567', interests: ['bim'], preferredTime: 'Sunday mornings',
  message: 'Two villa projects.', status: 'new', ownerNotes: null, createdAt: '2026-12-26T10:00:00.000Z', updatedAt: '2026-12-26T10:00:00.000Z', ...o,
});

function renderIt(at = '/projects/website') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[at]}><WebsiteAdminPage /></MemoryRouter></QueryClientProvider>);
}

describe('WebsiteAdminPage (Platform Owner only)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listDemoRequests.mockResolvedValue([demo({}), demo({ id: 'd2', name: 'Omar Khalid', company: 'Desert Contracting', status: 'closed', phone: null, interests: [] })]);
    api.listIncidents.mockResolvedValue([]);
    api.updateDemoRequest.mockResolvedValue(demo({ status: 'contacted' }));
    pub.fetchStatus.mockResolvedValue({ components: [], overall: 'operational' });
  });

  it('lists open demo requests with ways to reply, hiding closed ones until asked', async () => {
    const user = userEvent.setup();
    renderIt();
    const card = await screen.findByRole('article', { name: 'Sara Ahmed, Gulf Builders' });
    expect(within(card).getByRole('link', { name: 'sara@example.com' })).toHaveAttribute('href', expect.stringContaining('mailto:sara@example.com'));
    expect(within(card).getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', 'https://wa.me/971501234567');
    expect(within(card).getByText('BIM')).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Omar Khalid, Desert Contracting' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'All (2)' }));
    expect(screen.getByRole('article', { name: 'Omar Khalid, Desert Contracting' })).toBeInTheDocument();
  });

  it('changes a request\'s status', async () => {
    const user = userEvent.setup();
    renderIt();
    const card = await screen.findByRole('article', { name: 'Sara Ahmed, Gulf Builders' });
    await pick(user, within(card).getByLabelText('Status'), /contacted/i);
    expect(api.updateDemoRequest).toHaveBeenCalledWith('d1', { status: 'contacted' });
  });

  it('publishes an incident only once a part is chosen', async () => {
    const user = userEvent.setup();
    api.createIncident.mockResolvedValue({});
    renderIt('/projects/website?tab=status');
    await user.click(await screen.findByRole('button', { name: 'Report an incident' }));
    const form = screen.getByRole('form', { name: 'Report an incident' });
    await user.type(within(form).getByLabelText(/Title/), 'Slow drawing uploads');
    await user.type(within(form).getByLabelText(/First update/), 'Uploads are slow; we are on it.');
    const publish = within(form).getByRole('button', { name: 'Publish on status page' });
    expect(publish).toBeDisabled();
    await user.click(within(form).getByLabelText('File storage'));
    await user.click(publish);
    expect(api.createIncident).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Slow drawing uploads', impact: 'minor', status: 'investigating', components: ['storage'],
    }));
  });
});

describe('demo request notifications', () => {
  it('open Platform owner > Website on that request, with no project needed', () => {
    expect(isProjectlessResource('demo_request')).toBe(true);
    expect(notificationRoute('demo_request', '', 'd1')).toBe('/projects/website?id=d1');
    expect(notificationRoute('issue', '', 'x')).toBeNull();
  });
});
