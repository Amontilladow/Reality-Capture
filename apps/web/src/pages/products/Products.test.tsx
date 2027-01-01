import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProductsPage from './ProductsPage';
import FormaPage from './FormaPage';
import { renderWithProviders } from '../../test/render';
import * as api from '../../lib/api/forma.api';
import * as blob from '../../lib/api/blob';

// SHA-256 of "hello".
const HELLO = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';
const release: api.FormaRelease = {
  version: '0.9.0', releaseDate: '2027-01-01', fileName: 'FORMA_by_M4OS_0.9.0.zip', sizeBytes: 5,
  sha256: HELLO, requirements: ['Python 3.11 or newer'], notice: 'Review build.',
};
const file = (text: string) => Object.assign(new Blob([text]), { arrayBuffer: async () => new TextEncoder().encode(text).buffer });

async function openDrawer(value: api.FormaRelease | null) {
  vi.spyOn(api, 'getFormaRelease').mockResolvedValue(value);
  const user = userEvent.setup();
  renderWithProviders(<ProductsPage />);
  await user.click(screen.getByRole('button', { name: 'Download' }));
  return user;
}

afterEach(() => vi.restoreAllMocks());

describe('Products and FORMA', () => {
  it('lists FORMA beside NEXUS and VYRA', () => {
    renderWithProviders(<ProductsPage />);
    for (const name of ['FORMA', 'NEXUS', 'VYRA']) expect(screen.getByRole('heading', { name })).toBeInTheDocument();
  });

  it('shows the release facts and saves a file that matches its checksum', async () => {
    const save = vi.spyOn(blob, 'saveBlob').mockImplementation(() => {});
    vi.spyOn(api, 'fetchFormaPackage').mockResolvedValue(file('hello'));
    const user = await openDrawer(release);
    expect(await screen.findByText(HELLO)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Download FORMA' }));
    expect(await screen.findByText(/Checksum verified/)).toBeInTheDocument();
    expect(save).toHaveBeenCalledWith(expect.anything(), release.fileName, 60_000);
  });

  it('does not save a file that fails the checksum', async () => {
    const save = vi.spyOn(blob, 'saveBlob').mockImplementation(() => {});
    vi.spyOn(api, 'fetchFormaPackage').mockResolvedValue(file('tampered'));
    const user = await openDrawer(release);
    await user.click(await screen.findByRole('button', { name: 'Download FORMA' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('did not match its checksum');
    expect(save).not.toHaveBeenCalled();
  });

  it('says so when nothing is released, with no download button', async () => {
    await openDrawer(null);
    expect(await screen.findByText('FORMA has not been released yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download FORMA' })).not.toBeInTheDocument();
  });

  it('uses the FORMA favicon on its page and restores the M4OS one on leaving', () => {
    document.head.innerHTML = '<link rel="icon" href="/favicon.png">';
    const view = renderWithProviders(<FormaPage />);
    expect(document.head.querySelector('link[rel="icon"]')?.getAttribute('href')).not.toBe('/favicon.png');
    view.unmount();
    expect(document.head.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe('/favicon.png');
  });
});
