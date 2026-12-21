import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MailBody } from './MailBody';

describe('MailBody', () => {
  it('shows HTML mail only in a fully sandboxed iframe whose CSP blocks all network requests', () => {
    render(<MailBody html={'<p>hi</p><img src="https://tracker.example/p.gif"><script>alert(1)</script>'} text={null} />);
    const frame = screen.getByTitle('Message content') as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
    const doc = frame.getAttribute('srcdoc') ?? '';
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain("img-src data:");
    expect(doc).not.toMatch(/connect-src|script-src/);
  });
  it('renders plain text as text, never as markup', () => {
    render(<MailBody html={null} text={'<b>not bold</b>'} />);
    expect(screen.getByText('<b>not bold</b>')).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();
  });
});
