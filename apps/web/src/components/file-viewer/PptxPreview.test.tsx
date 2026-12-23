import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import PptxPreview from './PptxPreview';

vi.mock('./pptx-frame.ts?inline-bundle', () => ({ default: '/* frame */' }));

function frame() {
  return screen.getByTitle('Presentation preview') as HTMLIFrameElement;
}

function fromFrame(data: unknown, source: MessageEventSource | null = frame().contentWindow) {
  act(() => { window.dispatchEvent(new MessageEvent('message', { data, source })); });
}

describe('PptxPreview', () => {
  it('runs the renderer in a script-only sandbox and sends the file once the frame is ready', () => {
    render(<PptxPreview bytes={new Uint8Array([1, 2, 3]).buffer} />);
    expect(frame()).toHaveAttribute('sandbox', 'allow-scripts');
    expect(frame().getAttribute('srcdoc')).toContain('/* frame */');
    expect(screen.getByRole('status')).toHaveTextContent('Rendering slides…');
    const post = vi.spyOn(frame().contentWindow!, 'postMessage').mockImplementation(() => {});
    fromFrame({ source: 'eos-pptx', type: 'ready' });
    expect(post).toHaveBeenCalledTimes(1);
    const [msg, origin] = post.mock.calls[0] as unknown as [{ type: string; data: ArrayBuffer }, string];
    expect(msg.type).toBe('render');
    expect([...new Uint8Array(msg.data)]).toEqual([1, 2, 3]);
    expect(origin).toBe('*');
    fromFrame({ source: 'eos-pptx', type: 'done', slides: 12 });
    expect(screen.getByRole('status')).toHaveTextContent('12 slides. Layout is approximate');
  });

  it('ignores messages from anywhere but its frame', () => {
    render(<PptxPreview bytes={new ArrayBuffer(1)} />);
    fromFrame({ source: 'eos-pptx', type: 'done', slides: 3 }, null);
    fromFrame({ source: 'other', type: 'done', slides: 3 });
    expect(screen.getByRole('status')).toHaveTextContent('Rendering slides…');
  });

  it('shows a download hint when the deck cannot be read', () => {
    render(<PptxPreview bytes={new ArrayBuffer(1)} />);
    fromFrame({ source: 'eos-pptx', type: 'error' });
    expect(screen.getByText('This presentation could not be read. Download it to open it on your device.')).toBeInTheDocument();
  });
});
