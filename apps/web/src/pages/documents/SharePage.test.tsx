import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SharePage from './SharePage';
import { useAuthStore } from '../../store/auth.store';

vi.mock('../../components/share/SendPanel', () => ({
  SendPanel: ({ signedIn }: { signedIn: boolean }) => <div>SendPanel signedIn={String(signedIn)}</div>,
}));
vi.mock('../../components/share/ReceivePanel', () => ({
  ReceivePanel: ({ id, rawKey }: { id: string; rawKey: Uint8Array }) => <div>ReceivePanel {id} {rawKey.length}</div>,
}));
vi.mock('../../components/share/MyShares', () => ({
  MyShares: ({ refreshKey }: { refreshKey: number }) => <div>MyShares {refreshKey}</div>,
}));

const ID = 'abcdefghijklmnop';
const KEY = 'AAAAAAAAAAAAAAAAAAAAAA'; // 22 base64url chars = 16 bytes

function renderPage(embedded = false) {
  return render(<MemoryRouter><SharePage embedded={embedded} /></MemoryRouter>);
}

describe('SharePage', () => {
  beforeEach(() => {
    vi.stubGlobal('RTCPeerConnection', function RTCPeerConnection() {});
    history.replaceState(null, '', '/share');
    useAuthStore.setState({ accessToken: null, isHydrated: true });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('says the browser is unsupported without WebRTC', () => {
    vi.stubGlobal('RTCPeerConnection', undefined);
    renderPage();
    expect(screen.getByText(/can't do encrypted direct transfers/)).toBeInTheDocument();
    expect(screen.queryByText(/SendPanel/)).toBeNull();
  });

  it('shows the send panel signed out, with no stored shares', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Send files directly' })).toBeInTheDocument();
    expect(screen.getByText('SendPanel signedIn=false')).toBeInTheDocument();
    expect(screen.queryByText(/MyShares/)).toBeNull();
    expect(document.title).toMatch(/Send files/);
  });

  it('shows nothing in the panel until the session has hydrated', () => {
    useAuthStore.setState({ isHydrated: false });
    renderPage();
    expect(screen.queryByText(/SendPanel/)).toBeNull();
  });

  it('adds My shares for a signed-in user', () => {
    useAuthStore.setState({ accessToken: 't' });
    renderPage();
    expect(screen.getByText('SendPanel signedIn=true')).toBeInTheDocument();
    expect(screen.getByText('MyShares 0')).toBeInTheDocument();
  });

  it('receives a valid link and strips the key from the address bar', () => {
    history.replaceState(null, '', `/share#m4s=${ID}.${KEY}`);
    renderPage();
    expect(screen.getByRole('heading', { name: 'Files for you' })).toBeInTheDocument();
    expect(screen.getByText(`ReceivePanel ${ID} 16`)).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    expect(screen.getByRole('link', { name: 'Send your own files' })).toHaveAttribute('href', '/share');
  });

  it('flags an incomplete link, and "Send your own files" goes back to sending', () => {
    history.replaceState(null, '', '/share#m4s=short');
    renderPage(true);
    expect(screen.getByText(/This link is incomplete/)).toBeInTheDocument();
    const back = screen.getByRole('link', { name: 'Send your own files' });
    expect(back).toHaveAttribute('href', '/projects/share');
    fireEvent.click(back);
    expect(screen.getByText('SendPanel signedIn=false')).toBeInTheDocument();
  });

  it('picks up a link pasted into an open tab', () => {
    renderPage();
    history.replaceState(null, '', `/share#m4s=${ID}.${KEY}`);
    fireEvent(window, new HashChangeEvent('hashchange'));
    expect(screen.getByText(`ReceivePanel ${ID} 16`)).toBeInTheDocument();
  });
});
