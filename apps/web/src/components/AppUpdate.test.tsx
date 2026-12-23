import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { AppUpdate } from './AppUpdate';
import * as appUpdate from '../lib/app-update';

const state = vi.hoisted(() => ({ available: false, listeners: new Set<() => void>() }));
vi.mock('../lib/app-update', () => ({
  applyUpdate: vi.fn(() => true),
  isUpdateAvailable: () => state.available,
  onRouteChange: vi.fn(),
  startUpdateWatcher: vi.fn(),
  subscribeToUpdates: (l: () => void) => { state.listeners.add(l); return () => state.listeners.delete(l); },
}));

function Nav() {
  const navigate = useNavigate();
  return <button onClick={() => navigate('/projects')}>Go</button>;
}

function renderIt() {
  return render(<MemoryRouter initialEntries={['/']}><AppUpdate /><Nav /></MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  state.available = false;
  state.listeners.clear();
});

describe('AppUpdate', () => {
  it('starts the watcher and stays hidden with no new release', () => {
    renderIt();
    expect(appUpdate.startUpdateWatcher).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(appUpdate.onRouteChange).not.toHaveBeenCalled();
  });

  it('reports route changes after the first render', async () => {
    const user = userEvent.setup();
    renderIt();
    await user.click(screen.getByRole('button', { name: 'Go' }));
    expect(appUpdate.onRouteChange).toHaveBeenCalledTimes(1);
  });

  it('offers an Update button when a release is ready', async () => {
    const user = userEvent.setup();
    renderIt();
    act(() => { state.available = true; state.listeners.forEach((l) => l()); });
    expect(screen.getByRole('status')).toHaveTextContent('A new version of M4OS is ready.');
    await user.click(screen.getByRole('button', { name: 'Update' }));
    expect(appUpdate.applyUpdate).toHaveBeenCalled();
  });
});
