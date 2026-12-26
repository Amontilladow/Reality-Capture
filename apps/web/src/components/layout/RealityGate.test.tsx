import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../../test/render';
import { RealityGate } from './RealityGate';
import { applyRealityNav } from './nav-visibility';
import * as ownerApi from '../../lib/api/platform-owner.api';

vi.mock('../../lib/api/platform-owner.api', () => ({ getPlatformOwnerStatus: vi.fn() }));
const status = (realityCapture: boolean) => vi.mocked(ownerApi.getPlatformOwnerStatus).mockResolvedValue({ isOwner: false, engineeringToolsPublic: false, realityCapture });
const gate = () => renderWithProviders(<RealityGate on={<p>new page</p>} off={<p>earlier page</p>} />);

describe('Reality Capture switch', () => {
  it('shows the new page only to those who have it', async () => {
    status(true);
    gate();
    expect(await screen.findByText('new page')).toBeInTheDocument();
  });

  it('shows everyone else the earlier page, also when the answer cannot be read', async () => {
    vi.mocked(ownerApi.getPlatformOwnerStatus).mockRejectedValue(new Error('offline'));
    gate();
    expect(await screen.findByText('earlier page')).toBeInTheDocument();
  });

  it('keeps the earlier sidebar row for everyone else', () => {
    const groups = [{ id: 'reality-capture', items: [{ to: 'reality', label: 'Reality Capture', icon: () => null as never }] }];
    expect(applyRealityNav(groups, true)).toBe(groups);
    expect(applyRealityNav(groups, false)[0].items[0]).toMatchObject({ to: 'captures', label: 'Site capture' });
  });
});
