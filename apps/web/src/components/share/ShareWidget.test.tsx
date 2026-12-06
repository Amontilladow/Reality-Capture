import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { ShareWidget } from './ShareWidget';
import { useThemeStore } from '../../store/theme.store';

const handle = { setTheme: vi.fn(), destroy: vi.fn() };
const mount = vi.fn(() => handle);

describe('ShareWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.M4OSShare = { mount };
  });
  afterEach(() => {
    delete window.M4OSShare;
  });

  it('mounts the embed with the app theme and this app as the receive page', async () => {
    useThemeStore.setState({ theme: 'light' });
    const { container } = render(<ShareWidget />);
    await act(async () => {});
    expect(mount).toHaveBeenCalledTimes(1);
    expect(mount).toHaveBeenCalledWith(container.firstChild, {
      theme: 'light',
      receiveBase: `${window.location.origin}/share`,
      minHeight: 300,
    });
  });

  it('pushes theme changes live instead of remounting (keeps an active share alive)', async () => {
    useThemeStore.setState({ theme: 'dark' });
    render(<ShareWidget />);
    await act(async () => {});
    act(() => useThemeStore.setState({ theme: 'light' }));
    expect(mount).toHaveBeenCalledTimes(1);
    expect(handle.setTheme).toHaveBeenLastCalledWith('light');
  });

  it('forwards widget events and tears down on unmount', async () => {
    const onEvent = vi.fn();
    const { container, unmount } = render(<ShareWidget onEvent={onEvent} />);
    await act(async () => {});
    const el = container.firstChild as HTMLElement;
    el.dispatchEvent(new CustomEvent('m4os-share:transfer-complete', { detail: { role: 'sender' } }));
    expect(onEvent).toHaveBeenCalledWith('transfer-complete', { role: 'sender' });
    unmount();
    expect(handle.destroy).toHaveBeenCalled();
  });
});
