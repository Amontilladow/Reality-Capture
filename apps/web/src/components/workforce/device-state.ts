import type { WorkforceDeviceListItem } from '@engineeringos/types';

export const WORKFORCE_AGENT_INSTALLER_URL =
  'https://github.com/Amontilladow/Reality-Capture/releases/download/workforce-agent-latest/M4OS-WorkforceAgent-Setup.exe';

// An agent sends a heartbeat every 5 minutes and activity every minute while the PC is on.
const ONLINE_WINDOW_MS = 15 * 60 * 1000;

export function deviceState(d: Pick<WorkforceDeviceListItem, 'revokedAt' | 'isActive' | 'lastSeenAt'>, now = Date.now()): 'removed' | 'online' | 'offline' | 'never' {
  if (d.revokedAt || !d.isActive) return 'removed';
  if (!d.lastSeenAt) return 'never';
  return now - new Date(d.lastSeenAt).getTime() <= ONLINE_WINDOW_MS ? 'online' : 'offline';
}
