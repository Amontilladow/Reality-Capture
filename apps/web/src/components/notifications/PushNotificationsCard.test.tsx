import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { PushNotificationsCard } from './PushNotificationsCard';
import * as push from '../../lib/push';

vi.mock('../../lib/push', () => ({ disablePush: vi.fn(), enablePush: vi.fn(), getPushPublicKey: vi.fn(), getPushState: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(push.getPushPublicKey).mockResolvedValue('pub-key' as never);
});

describe('PushNotificationsCard', () => {
  it('stays hidden while push is not set up', async () => {
    vi.mocked(push.getPushState).mockResolvedValue('unavailable');
    const { container } = renderWithProviders(<PushNotificationsCard />);
    await waitFor(() => expect(push.getPushState).toHaveBeenCalledWith('pub-key'));
    expect(container).toBeEmptyDOMElement();
  });

  it('turns notifications on for this device', async () => {
    vi.mocked(push.getPushState).mockResolvedValue('off');
    vi.mocked(push.enablePush).mockResolvedValue('on');
    const user = userEvent.setup();
    renderWithProviders(<PushNotificationsCard />);
    await user.click(await screen.findByRole('button', { name: 'Turn on' }));
    expect(push.enablePush).toHaveBeenCalledWith('pub-key');
    expect(await screen.findByText(/Notifications are on for this device/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeInTheDocument();
  });

  it('shows an error when turning off fails', async () => {
    vi.mocked(push.getPushState).mockResolvedValue('on');
    vi.mocked(push.disablePush).mockRejectedValue(new Error('Could not unsubscribe'));
    const user = userEvent.setup();
    renderWithProviders(<PushNotificationsCard />);
    await user.click(await screen.findByRole('button', { name: 'Turn off' }));
    expect(await screen.findByText('Could not unsubscribe')).toBeInTheDocument();
  });

  it('explains blocked, iOS and unsupported browsers without a button', async () => {
    vi.mocked(push.getPushState).mockResolvedValueOnce('blocked');
    const first = renderWithProviders(<PushNotificationsCard />);
    expect(await screen.findByText(/Notifications are blocked for M4OS/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    first.unmount();
    vi.mocked(push.getPushState).mockResolvedValueOnce('ios-install');
    const second = renderWithProviders(<PushNotificationsCard />);
    expect(await screen.findByText(/Add to Home Screen/)).toBeInTheDocument();
    second.unmount();
    vi.mocked(push.getPushState).mockRejectedValueOnce(new Error('no SW'));
    renderWithProviders(<PushNotificationsCard />);
    expect(await screen.findByText(/This browser can’t show notifications/)).toBeInTheDocument();
  });
});
