import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import DocxPreview from './DocxPreview';

const docx = vi.hoisted(() => ({ renderAsync: vi.fn() }));
vi.mock('docx-preview', () => docx);

beforeEach(() => vi.clearAllMocks());

function frameDoc() {
  return (screen.getByTitle('Word document preview') as HTMLIFrameElement).contentDocument!;
}

describe('DocxPreview', () => {
  it('renders into the sandboxed frame without script, and strips unsafe links and embeds', async () => {
    docx.renderAsync.mockImplementation(async (_blob: Blob, body: HTMLElement) => {
      body.innerHTML = '<p>Spec</p><a href="javascript:alert(1)">bad</a><a href="https://m4.test">good</a><script>evil()</script><iframe></iframe>';
    });
    render(<DocxPreview bytes={new ArrayBuffer(4)} />);
    const frame = screen.getByTitle('Word document preview');
    expect(frame).toHaveAttribute('sandbox', 'allow-same-origin');
    expect(screen.getByText('Rendering document…')).toBeInTheDocument();
    fireEvent.load(frame);
    await waitFor(() => expect(screen.queryByText('Rendering document…')).not.toBeInTheDocument());
    const doc = frameDoc();
    expect(doc.body.textContent).toContain('Spec');
    expect(doc.querySelector('a:not([href])')?.textContent).toBe('bad');
    expect(doc.querySelector('a[href]')).toHaveAttribute('href', 'https://m4.test');
    expect(doc.querySelector('script')).toBeNull();
    expect(doc.querySelector('iframe')).toBeNull();
    expect(docx.renderAsync).toHaveBeenCalledWith(expect.any(Blob), doc.body, expect.anything(), expect.objectContaining({ renderAltChunks: false, experimental: false }));
  });

  it('shows a download hint when the document cannot be rendered', async () => {
    docx.renderAsync.mockRejectedValue(new Error('not a docx'));
    render(<DocxPreview bytes={new ArrayBuffer(4)} />);
    fireEvent.load(screen.getByTitle('Word document preview'));
    expect(await screen.findByText('This document could not be displayed. Download it to open it in Word.')).toBeInTheDocument();
  });
});
