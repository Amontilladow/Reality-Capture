import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FileAttachmentLink } from './FileAttachmentLink';

describe('FileAttachmentLink', () => {
  it('opens the attachment in the file viewer instead of a new tab', async () => {
    render(<FileAttachmentLink url="https://storage.example/a/setup.exe?sig=1" name="setup.exe">setup.exe</FileAttachmentLink>);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'setup.exe' }));
    expect(screen.getByRole('dialog', { name: 'setup.exe' })).toBeInTheDocument();
  });

  it('downloads through the signed URL from the viewer', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    render(<FileAttachmentLink url="https://storage.example/a/setup.exe?sig=1" name="setup.exe">setup.exe</FileAttachmentLink>);
    await userEvent.click(screen.getByRole('button', { name: 'setup.exe' }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Download' })[0]);
    expect(open).toHaveBeenCalledWith('https://storage.example/a/setup.exe?sig=1', '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });
});
