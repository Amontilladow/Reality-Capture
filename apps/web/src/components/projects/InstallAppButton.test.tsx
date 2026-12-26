import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { InstallAppButton } from './InstallAppButton';
import { startInstallPromptCapture, __resetInstallStateForTests } from '../../lib/pwa-install';

const DESKTOP_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const DESKTOP_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';

let standalone = false;
function setUa(ua: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
}

beforeAll(() => startInstallPromptCapture());

beforeEach(() => {
  standalone = false;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (q: string) => ({ matches: standalone && q.includes('standalone'), media: q, addEventListener() {}, removeEventListener() {} }),
  });
  Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 0, configurable: true });
  setUa(DESKTOP_CHROME);
});

afterEach(() => act(() => __resetInstallStateForTests()));

function fireInstallPrompt(outcome: 'accepted' | 'dismissed' = 'accepted') {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
  const prompt = vi.fn(() => Promise.resolve());
  event.prompt = prompt;
  event.userChoice = Promise.resolve({ outcome });
  act(() => { window.dispatchEvent(event); });
  return { event, prompt };
}

describe('InstallAppButton', () => {
  it('stays hidden on a browser that cannot install web apps (Firefox on a PC)', () => {
    setUa(DESKTOP_FIREFOX);
    render(<InstallAppButton />);
    expect(screen.queryByTestId('install-app-button')).not.toBeInTheDocument();
  });

  it('shows on an Android phone before the browser offers installing, with the menu steps', () => {
    setUa(ANDROID_CHROME);
    Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 5, configurable: true });
    render(<InstallAppButton />);
    fireEvent.click(screen.getByTestId('install-app-button'));
    expect(screen.getByRole('dialog', { name: 'Install M4OS on this phone' })).toBeInTheDocument();
  });

  it('shows on Chrome or Edge on a PC before the offer, with the install steps', () => {
    render(<InstallAppButton />);
    fireEvent.click(screen.getByTestId('install-app-button'));
    expect(screen.getByRole('dialog', { name: 'Install M4OS on this computer' })).toBeInTheDocument();
  });

  it('hides when the browser confirms M4OS is already installed on this device', async () => {
    setUa(ANDROID_CHROME);
    Object.defineProperty(window.navigator, 'getInstalledRelatedApps', { configurable: true, value: () => Promise.resolve([{ platform: 'webapp' }]) });
    render(<InstallAppButton />);
    await waitFor(() => expect(screen.queryByTestId('install-app-button')).not.toBeInTheDocument());
    delete (window.navigator as unknown as Record<string, unknown>).getInstalledRelatedApps;
  });

  it('appears when Chrome or Edge offers installing, opens the real install window, and hides once installed', async () => {
    render(<InstallAppButton />);
    const { event, prompt } = fireInstallPrompt('accepted');
    expect(event.defaultPrevented).toBe(true);
    const button = screen.getByTestId('install-app-button');
    expect(button).toHaveTextContent('Install M4OS app');
    await act(async () => { fireEvent.click(button); });
    expect(prompt).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId('install-app-button')).not.toBeInTheDocument());
  });

  it('hides when the browser reports M4OS was installed', () => {
    render(<InstallAppButton />);
    fireInstallPrompt();
    expect(screen.getByTestId('install-app-button')).toBeInTheDocument();
    act(() => { window.dispatchEvent(new Event('appinstalled')); });
    expect(screen.queryByTestId('install-app-button')).not.toBeInTheDocument();
  });

  it('shows the Add to Home Screen steps on iPhone', () => {
    setUa(IPHONE);
    Object.defineProperty(window.navigator, 'maxTouchPoints', { value: 5, configurable: true });
    render(<InstallAppButton />);
    fireEvent.click(screen.getByTestId('install-app-button'));
    expect(screen.getByRole('dialog', { name: 'Add M4OS to your Home Screen' })).toBeInTheDocument();
    expect(screen.getByText('Add to Home Screen')).toBeInTheDocument();
  });

  it('shows the Add to Dock steps on Safari for Mac', () => {
    setUa(MAC_SAFARI);
    render(<InstallAppButton />);
    fireEvent.click(screen.getByTestId('install-app-button'));
    expect(screen.getByRole('dialog', { name: 'Add M4OS to your Dock' })).toBeInTheDocument();
  });

  it('is hidden when M4OS is already open as the installed app', () => {
    standalone = true;
    setUa(IPHONE);
    render(<InstallAppButton />);
    fireInstallPrompt();
    expect(screen.queryByTestId('install-app-button')).not.toBeInTheDocument();
  });
});
