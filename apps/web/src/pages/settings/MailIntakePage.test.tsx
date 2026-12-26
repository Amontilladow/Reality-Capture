import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import MailIntakePage from './MailIntakePage';
import * as mi from '../../lib/api/mail-intake.api';
import { listProjects } from '../../lib/api/projects.api';
import { listUsers } from '../../lib/api/users.api';
import { listProjectContractors } from '../../lib/api/project-contractors.api';

vi.mock('../../lib/api/mail-intake.api', () => ({
  getMailIntakeStatus: vi.fn(), getIntakeConnection: vi.fn(), connectOpenInbox: vi.fn(), disconnectOpenInbox: vi.fn(), syncMailIntake: vi.fn(),
  listIntakeAddresses: vi.fn(), addIntakeAddress: vi.fn(), setIntakeAddressActive: vi.fn(), removeIntakeAddress: vi.fn(),
  listIntakeItems: vi.fn(), registerIntakeFile: vi.fn(), dismissIntakeFile: vi.fn(),
}));
vi.mock('../../lib/api/projects.api', () => ({ listProjects: vi.fn() }));
vi.mock('../../lib/api/users.api', () => ({ listUsers: vi.fn() }));
vi.mock('../../lib/api/project-contractors.api', () => ({ listProjectContractors: vi.fn() }));

const pendingItem: mi.IntakeItem = {
  id: 'i1', addressId: 'a2', projectId: 'p1', projectName: 'YBV', fromAddress: 'dc@sub.ae', fromName: 'Sub DC', subject: 'Shop drawings L1',
  receivedAt: '2026-12-26T08:00:00Z', target: 'document', status: 'pending_review', resourceType: null, resourceId: null, parentItemId: null, bodyText: 'Please review',
  errorCode: null,
  files: [
    { name: 'YBV-SD-MEP-0012_Rev B.pdf', size: 2048, contentType: 'application/pdf', storageKey: 'k1', skippedReason: null },
    { name: 'model.dwg', size: 4096, contentType: 'application/acad', storageKey: null, skippedReason: 'type' },
  ],
  suggestions: [{ drawingNumber: 'YBV-SD-MEP-0012', revisionNumber: 'B', drawingTitle: 'Shop drawings L1' }, null],
};
const filedItem: mi.IntakeItem = { ...pendingItem, id: 'i2', addressId: 'a1', target: 'rfi', status: 'filed', subject: 'Sleeve clash', resourceType: 'rfi', resourceId: 'r1', files: [], suggestions: undefined };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(mi.getMailIntakeStatus).mockResolvedValue({ enabled: true });
  vi.mocked(mi.getIntakeConnection).mockResolvedValue({ baseUrl: 'https://mail.m4os.com', lastSyncAt: null, lastErrorCode: null, webhookPath: '/mail-intake/openinbox/c/<token>' });
  vi.mocked(mi.listIntakeAddresses).mockResolvedValue([
    { id: 'a1', projectId: 'p1', projectName: 'YBV', address: 'ybv-rfi@m4os.com', target: 'rfi', documentCategory: null, rfiDiscipline: 'mechanical', fileAsUserId: 'u1', fileAsUserName: 'Ali Hamad', alertRole: 'bim_coordinator', allowedSenderDomains: ['pmc.ae'], isActive: true },
    { id: 'a2', projectId: 'p1', projectName: 'YBV', address: 'ybv-docs@m4os.com', target: 'document', documentCategory: 'SITE_DRAWING', rfiDiscipline: null, fileAsUserId: 'u1', fileAsUserName: 'Ali Hamad', alertRole: null, allowedSenderDomains: [], isActive: false },
  ]);
  vi.mocked(mi.listIntakeItems).mockResolvedValue([pendingItem, filedItem]);
  vi.mocked(listProjects).mockResolvedValue({ data: [{ id: 'p1', name: 'YBV' }] } as never);
  vi.mocked(listUsers).mockResolvedValue({ data: [{ id: 'u1', firstName: 'Ali', lastName: 'Hamad', email: 'ali@m4.com', companyRole: 'bim_coordinator' }] } as never);
  vi.mocked(listProjectContractors).mockResolvedValue([]);
});

describe('MailIntakePage', () => {
  it('says so when the feature is off', async () => {
    vi.mocked(mi.getMailIntakeStatus).mockRejectedValue(new Error('404'));
    renderWithProviders(<MailIntakePage />);
    expect(await screen.findByText('Email intake is not enabled for this workspace yet.')).toBeInTheDocument();
    expect(mi.getIntakeConnection).not.toHaveBeenCalled();
  });

  it('connects with a trimmed address and key and shows the webhook address once', async () => {
    vi.mocked(mi.getIntakeConnection).mockResolvedValue(null);
    vi.mocked(mi.connectOpenInbox).mockResolvedValue({ webhookPath: '/mail-intake/openinbox/c/abc', webhookToken: 'abc' });
    const user = userEvent.setup();
    renderWithProviders(<MailIntakePage />);
    expect(await screen.findByText('Not connected')).toBeInTheDocument();
    const connect = screen.getByRole('button', { name: 'Connect' });
    expect(connect).toBeDisabled();
    await user.type(screen.getByLabelText('OpenInbox address'), ' https://mail.m4os.com ');
    await user.type(screen.getByLabelText('Inbox API key'), 'oik_123 ');
    await user.click(connect);
    await waitFor(() => expect(mi.connectOpenInbox).toHaveBeenCalledWith({ baseUrl: 'https://mail.m4os.com', apiKey: 'oik_123' }));
    expect(await screen.findByText(/shown only once/)).toBeInTheDocument();
    expect(screen.getByText(/\/api\/v1\/mail-intake\/openinbox\/c\/abc$/)).toBeInTheDocument();
    expect(screen.getByLabelText('Inbox API key')).toHaveValue('');
  });

  it('checks for new mail and reports what was filed', async () => {
    vi.mocked(mi.syncMailIntake).mockResolvedValue({ checked: 3, filed: 2, skipped: 1, failed: 0 });
    const user = userEvent.setup();
    renderWithProviders(<MailIntakePage />);
    await user.click(await screen.findByRole('button', { name: 'Check for new mail' }));
    expect(await screen.findByText('Checked 3 new mails: 2 filed, 1 skipped, 0 failed.')).toBeInTheDocument();
  });

  it('shows a key the server no longer accepts', async () => {
    vi.mocked(mi.getIntakeConnection).mockResolvedValue({ baseUrl: 'https://mail.m4os.com', lastSyncAt: '2026-12-26T08:00:00Z', lastErrorCode: 'http_401', webhookPath: '' });
    renderWithProviders(<MailIntakePage />);
    expect(await screen.findByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByText(/no longer accepts the API key/)).toBeInTheDocument();
  });

  it('lists addresses and pauses one', async () => {
    vi.mocked(mi.setIntakeAddressActive).mockResolvedValue({ updated: true });
    const user = userEvent.setup();
    renderWithProviders(<MailIntakePage />);
    expect(await screen.findByText('ybv-rfi@m4os.com')).toBeInTheDocument();
    expect(screen.getByText('Only from pmc.ae')).toBeInTheDocument();
    expect(screen.getByText('YBV · Documents Hub review (Site Drawings)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(mi.setIntakeAddressActive).toHaveBeenCalledWith('a1', false));
  });

  it('adds an RFI address with its discipline, person, role and sender domains', async () => {
    vi.mocked(mi.addIntakeAddress).mockResolvedValue({ id: 'n1' });
    const user = userEvent.setup();
    renderWithProviders(<MailIntakePage />);
    await screen.findByText('ybv-rfi@m4os.com');
    const add = screen.getByRole('button', { name: 'Add address' });
    expect(add).toBeDisabled();
    await user.type(screen.getByLabelText('Address'), 'ybv-snags@m4os.com');
    await user.click(screen.getByRole('combobox', { name: 'Project' }));
    await user.click(await screen.findByRole('option', { name: 'YBV' }));
    await user.click(screen.getByRole('combobox', { name: 'File as' }));
    await user.click(await screen.findByRole('option', { name: 'Ali Hamad' }));
    await user.type(screen.getByLabelText('Only accept mail from (optional)'), 'pmc.ae, sub.ae');
    await user.click(add);
    await waitFor(() => expect(mi.addIntakeAddress).toHaveBeenCalledWith({
      projectId: 'p1', address: 'ybv-snags@m4os.com', target: 'rfi', rfiDiscipline: 'other', documentCategory: undefined, fileAsUserId: 'u1', alertRole: undefined, allowedSenderDomains: ['pmc.ae', 'sub.ae'],
    }));
  });

  it('registers an emailed drawing with the suggested fields, and shows skipped files', async () => {
    vi.mocked(mi.registerIntakeFile).mockResolvedValue({ drawingId: 'd1' });
    const user = userEvent.setup();
    renderWithProviders(<MailIntakePage />);
    const card = (await screen.findAllByText('Shop drawings L1'))[0].closest('li')!;
    expect(within(card).getByText(/Sub DC · dc@sub.ae/)).toBeInTheDocument();
    expect(within(card).getByText('Not filed: file type not accepted here.')).toBeInTheDocument();
    expect(within(card).getByLabelText('Number')).toHaveValue('YBV-SD-MEP-0012');
    expect(within(card).getByLabelText('Revision')).toHaveValue('B');
    await user.click(within(card).getByRole('button', { name: 'Register in Documents Hub' }));
    await waitFor(() => expect(mi.registerIntakeFile).toHaveBeenCalledWith('i1', 0, { drawingNumber: 'YBV-SD-MEP-0012', drawingTitle: 'Shop drawings L1', revisionNumber: 'B' }));
  });

  it('lists recent mail with its status and a link to the RFI', async () => {
    renderWithProviders(<MailIntakePage />);
    expect(await screen.findByText('Sleeve clash')).toBeInTheDocument();
    expect(screen.getByText('Filed')).toBeInTheDocument();
    expect(screen.getAllByText('Pending Engineering Review').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/projects/p1/rfis/r1');
  });
});
