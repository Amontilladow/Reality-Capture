import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RemoteDesktopPage from './RemoteDesktopPage';
import { useAuthStore } from '../store/auth.store';

const KEY = 'm4os.remote-desktop.hosts.u1';

function renderPage() {
  return render(<MemoryRouter><RemoteDesktopPage /></MemoryRouter>);
}

function addPc(name: string, address: string) {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('Address from TailRemote'), { target: { value: address } });
  fireEvent.click(screen.getByRole('button', { name: 'Save PC' }));
}

describe('RemoteDesktopPage', () => {
  beforeEach(() => {
    localStorage.clear();
    useAuthStore.setState({ user: { id: 'u1' } as never });
  });

  it('starts empty and links only to the official TailRemote pages', () => {
    renderPage();
    expect(screen.getByText(/No PCs saved yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Official downloads' })).toHaveAttribute('href', 'https://github.com/LewisOrton/tailremote/releases/latest');
    expect(screen.getByRole('link', { name: 'TailRemote website' })).toHaveAttribute('href', 'https://tailremote.com');
  });

  it('rejects an unusable address', () => {
    renderPage();
    addPc('Bad', 'javascript:alert(1)');
    expect(screen.getByRole('status')).toHaveTextContent(/Enter the address shown by TailRemote/);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('saves a PC with https added, clears the form and stores it per user', () => {
    renderPage();
    addPc('  Office  ', 'pc-1.tailnet.ts.net:7443');
    expect(screen.getByText('Office')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', 'https://pc-1.tailnet.ts.net:7443/');
    expect(screen.getByRole('status')).toHaveTextContent('Saved in this browser.');
    expect(screen.getByLabelText('Name')).toHaveValue('');
    const stored = JSON.parse(localStorage.getItem(KEY)!);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ name: 'Office', url: 'https://pc-1.tailnet.ts.net:7443/' });
  });

  it('names an unnamed PC "My PC" and loads saved PCs on the next visit', () => {
    const { unmount } = renderPage();
    addPc('', 'https://site-pc.ts.net');
    expect(screen.getByText('My PC')).toBeInTheDocument();
    unmount();
    renderPage();
    expect(screen.getByText('My PC')).toBeInTheDocument();
  });

  it('removes a PC', () => {
    renderPage();
    addPc('Site', 'site.ts.net');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText(/No PCs saved yet/)).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual([]);
  });

  it('refuses more than 20 PCs', () => {
    localStorage.setItem(KEY, JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ id: `h${i}`, name: `PC ${i}`, url: `https://pc${i}.ts.net/` }))));
    renderPage();
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(20);
    addPc('One more', 'extra.ts.net');
    expect(screen.getByRole('status')).toHaveTextContent('You can save up to 20 PCs. Remove one first.');
    expect(screen.queryByText('One more')).toBeNull();
  });
});
