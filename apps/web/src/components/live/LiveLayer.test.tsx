import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../test/render';

vi.mock('../../lib/api/notifications.api', () => ({ listNotifications: vi.fn() }));
vi.mock('../../lib/notification-socket', () => ({
  subscribeToNotificationSocket: () => () => {},
  getNotificationSocketSnapshot: () => null,
}));

import { listNotifications } from '../../lib/api/notifications.api';
import { LiveActivityFeed } from './LiveActivityFeed';
import { LiveHero } from './LiveHero';

const note = (id: string, title: string, readAt?: string) => ({
  id, title, createdAt: new Date().toISOString(), priority: 'normal', readAt, resourceType: 'issue', resourceId: `r-${id}`, projectId: 'p1',
});

describe('live layer', () => {
  beforeEach(() => {
    vi.mocked(listNotifications).mockResolvedValue({ data: [note('1', 'Issue raised on level 2'), note('2', 'Drawing approved', 'x')] } as never);
  });

  it('Live activity lists the latest activity under a LIVE badge', async () => {
    renderWithProviders(<LiveActivityFeed />);
    expect(screen.getByText('LIVE')).toBeInTheDocument();
    expect(await screen.findByText('Issue raised on level 2')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: 'Unread' })).toHaveLength(1);
  });

  it('the hero ticker reads each item once to assistive tech', async () => {
    renderWithProviders(<LiveHero eyebrow="Workspace live" title="Hello" />);
    expect(screen.getByRole('heading', { name: 'Hello' })).toBeInTheDocument();
    const items = await screen.findAllByText('Drawing approved');
    // The track repeats the items for a seamless loop; the copy is hidden.
    expect(items).toHaveLength(2);
    expect(items[1].closest('li')).toHaveAttribute('aria-hidden', 'true');
  });
});
