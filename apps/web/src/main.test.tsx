import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';

const boot = vi.hoisted(() => ({ installChunkErrorReload: vi.fn() }));
vi.mock('./lib/app-update', () => boot);
vi.mock('./App', () => ({ default: () => <div>App shell</div> }));
vi.mock('./components/AppUpdate', () => ({ AppUpdate: () => <div>Update banner</div> }));
vi.mock('./components/ui/Toast', () => ({ ToastViewport: () => <div>Toasts</div> }));
vi.mock('./components/ui/ConfirmHost', () => ({ ConfirmHost: () => <div>Confirm host</div> }));
vi.mock('./fonts.css', () => ({}));
vi.mock('./index.css', () => ({}));

describe('main entry', () => {
  it('installs the chunk-error reload, mounts the app and drops the prerendered copy once React paints', async () => {
    document.body.innerHTML = '<div id="prerender"><h1>Static copy</h1></div><div id="root"></div>';
    await import('./main');
    expect(boot.installChunkErrorReload).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('App shell')).toBeInTheDocument();
    expect(screen.getByText('Update banner')).toBeInTheDocument();
    expect(screen.getByText('Toasts')).toBeInTheDocument();
    // The confirm dialog host is a lazy chunk (homepage speed), mounted just after the first paint.
    expect(await screen.findByText('Confirm host')).toBeInTheDocument();
    await waitFor(() => expect(document.getElementById('prerender')).toBeNull());
  });
});
