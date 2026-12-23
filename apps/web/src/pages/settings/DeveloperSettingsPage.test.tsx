import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { useAuthStore } from '../../store/auth.store';
import DeveloperSettingsPage from './DeveloperSettingsPage';
import * as keys from '../../lib/api/api-keys.api';
import * as hooks from '../../lib/api/webhooks.api';
import { listProjects } from '../../lib/api/projects.api';

vi.mock('../../lib/api/api-keys.api', () => ({ listApiKeys: vi.fn(), createApiKey: vi.fn(), revokeApiKey: vi.fn(), setApiKeyProjects: vi.fn() }));
vi.mock('../../lib/api/webhooks.api', async (orig) => ({
  ...(await orig<typeof import('../../lib/api/webhooks.api')>()),
  listWebhookEndpoints: vi.fn(), createWebhookEndpoint: vi.fn(), deleteWebhookEndpoint: vi.fn(), setWebhookActive: vi.fn(), listWebhookDeliveries: vi.fn(),
}));
vi.mock('../../lib/api/projects.api', () => ({ listProjects: vi.fn() }));
vi.mock('../../components/projects/SignupLinkSection', () => ({ SignupLinkSection: () => <div>Signup link controls</div> }));

function section(title: string) {
  return screen.getByRole('heading', { name: title }).closest('section') as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: { id: 'u1', companyRole: 'company_admin' } as never });
  vi.mocked(listProjects).mockResolvedValue({ data: [{ id: 'p1', name: 'YBV' }, { id: 'p2', name: 'DIRS' }] } as never);
  vi.mocked(keys.listApiKeys).mockResolvedValue([
    { id: 'k1', name: 'Procore sync', keyPrefix: 'eos_ab', scopes: [], projectAccess: 'scoped', projectIds: ['p1'], createdBy: 'u1', createdAt: '' },
    { id: 'k2', name: 'Old BI', keyPrefix: 'eos_cd', scopes: [], projectAccess: 'legacy_all', projectIds: [], createdBy: 'u1', createdAt: '' },
    { id: 'k3', name: 'Gone', keyPrefix: 'eos_ef', scopes: [], projectAccess: 'scoped', projectIds: [], revokedAt: '2026-01-01', createdBy: 'u1', createdAt: '' },
  ]);
  vi.mocked(hooks.listWebhookEndpoints).mockResolvedValue([
    { id: 'w1', url: 'https://hooks.test/a', eventTypes: ['issue.created'], isActive: true, createdBy: 'u1', createdAt: '', updatedAt: '' },
  ]);
  vi.mocked(hooks.listWebhookDeliveries).mockResolvedValue([{ id: 'dl1', eventType: 'issue.created', status: 'failed', attempts: 3, createdAt: '' }]);
});

describe('DeveloperSettingsPage', () => {
  it('hides the sign-up link from company admins and shows it to super admins', async () => {
    const view = renderWithProviders(<DeveloperSettingsPage />);
    expect(screen.queryByText('Signup link controls')).not.toBeInTheDocument();
    view.unmount();
    useAuthStore.setState({ user: { id: 'u1', companyRole: 'super_admin' } as never });
    renderWithProviders(<DeveloperSettingsPage />);
    expect(screen.getByText('Signup link controls')).toBeInTheDocument();
  });

  it('lists keys with their project scope and status', async () => {
    renderWithProviders(<DeveloperSettingsPage />);
    const keysSection = section('Public API keys');
    expect(await within(keysSection).findByText('1 project: YBV')).toBeInTheDocument();
    expect(within(keysSection).getByText('Company-wide (assign projects)')).toBeInTheDocument();
    expect(within(keysSection).getByText('Revoked')).toBeInTheDocument();
    expect(within(keysSection).getAllByRole('button', { name: 'Revoke' })).toHaveLength(2);
  });

  it('generates a key limited to the chosen projects and reveals it once', async () => {
    vi.mocked(keys.createApiKey).mockResolvedValue({ id: 'k9', apiKey: 'eos_secret_123' } as never);
    const writeText = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    renderWithProviders(<DeveloperSettingsPage />);
    const keysSection = section('Public API keys');
    const generate = within(keysSection).getByRole('button', { name: 'Generate key' });
    await user.type(within(keysSection).getByLabelText('Name'), 'Power BI');
    expect(generate).toBeDisabled();
    await user.click(await within(keysSection).findAllByRole('button', { name: 'Select all' }).then((b) => b[0]));
    await user.click(generate);
    await waitFor(() => expect(keys.createApiKey).toHaveBeenCalledWith('Power BI', ['p1', 'p2']));
    expect(await within(keysSection).findByDisplayValue('eos_secret_123')).toBeInTheDocument();
    await user.click(within(keysSection).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('eos_secret_123');
  });

  it('reassigns projects for a legacy key and revokes a key', async () => {
    vi.mocked(keys.setApiKeyProjects).mockResolvedValue({} as never);
    vi.mocked(keys.revokeApiKey).mockResolvedValue({ message: 'ok' });
    const user = userEvent.setup();
    renderWithProviders(<DeveloperSettingsPage />);
    const keysSection = section('Public API keys');
    await user.click(await within(keysSection).findByRole('button', { name: 'Assign projects' }));
    const save = within(keysSection).getByRole('button', { name: 'Save projects' });
    expect(save).toBeDisabled();
    const dirs = within(keysSection).getAllByLabelText('DIRS');
    await user.click(dirs[dirs.length - 1]);
    await user.click(save);
    await waitFor(() => expect(keys.setApiKeyProjects).toHaveBeenCalledWith('k2', ['p2']));
    await user.click(within(keysSection).getAllByRole('button', { name: 'Revoke' })[0]);
    await waitFor(() => expect(keys.revokeApiKey).toHaveBeenCalledWith('k1'));
  });

  it('adds a webhook and shows its signing secret', async () => {
    vi.mocked(hooks.createWebhookEndpoint).mockResolvedValue({ id: 'w2', secret: 'whsec_1' } as never);
    const user = userEvent.setup();
    renderWithProviders(<DeveloperSettingsPage />);
    const hookSection = section('Webhooks');
    await user.type(within(hookSection).getByLabelText('Endpoint URL (https)'), ' https://example.com/hook ');
    expect(within(hookSection).getByRole('button', { name: 'Add webhook' })).toBeDisabled();
    await user.click(within(hookSection).getByLabelText('capture.uploaded'));
    await user.click(within(hookSection).getByRole('button', { name: 'Add webhook' }));
    await waitFor(() => expect(hooks.createWebhookEndpoint).toHaveBeenCalledWith('https://example.com/hook', ['capture.uploaded']));
    expect(await within(hookSection).findByDisplayValue('whsec_1')).toBeInTheDocument();
  });

  it('shows deliveries, disables and deletes an endpoint', async () => {
    vi.mocked(hooks.setWebhookActive).mockResolvedValue({} as never);
    vi.mocked(hooks.deleteWebhookEndpoint).mockResolvedValue({ message: 'ok' });
    const user = userEvent.setup();
    renderWithProviders(<DeveloperSettingsPage />);
    const hookSection = section('Webhooks');
    expect(await within(hookSection).findByText('https://hooks.test/a')).toBeInTheDocument();
    await user.click(within(hookSection).getByRole('button', { name: 'Deliveries' }));
    expect(await within(hookSection).findByText('failed (3 attempts)')).toBeInTheDocument();
    expect(hooks.listWebhookDeliveries).toHaveBeenCalledWith('w1');
    await user.click(within(hookSection).getByRole('button', { name: 'Disable' }));
    await waitFor(() => expect(hooks.setWebhookActive).toHaveBeenCalledWith('w1', false));
    await user.click(within(hookSection).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(hooks.deleteWebhookEndpoint).toHaveBeenCalledWith('w1'));
  });

  it('shows empty states', async () => {
    vi.mocked(keys.listApiKeys).mockResolvedValue([]);
    vi.mocked(hooks.listWebhookEndpoints).mockResolvedValue([]);
    renderWithProviders(<DeveloperSettingsPage />);
    expect(await screen.findByText('No API keys yet.')).toBeInTheDocument();
    expect(await screen.findByText('No webhook endpoints yet.')).toBeInTheDocument();
  });
});
