import { buildPasswordResetEmail } from './password-reset-email';

describe('buildPasswordResetEmail', () => {
  const link = 'https://m4os.com/reset-password?token=abc123';

  it('names the product and account and includes the full link in both parts', () => {
    const { subject, text, html } = buildPasswordResetEmail('a@b.com', link);
    expect(subject).toBe('Reset your M4OS password');
    expect(text).toContain('M4OS');
    expect(text).toContain('a@b.com');
    expect(text).toContain(link);
    expect(html).toContain(`href="${link}"`);
    expect(html).toContain('<strong>a@b.com</strong>');
  });

  it('states the destination host and the one-hour, single-use validity', () => {
    const { text } = buildPasswordResetEmail('a@b.com', link);
    expect(text).toContain('opens m4os.com');
    expect(text).toContain('valid for 1 hour and can be used once');
  });

  it('escapes HTML in the address and link', () => {
    const { html } = buildPasswordResetEmail('<x>@b.com', 'https://m4os.com/r?a=1&b="2"');
    expect(html).not.toContain('<x>');
    expect(html).toContain('&lt;x&gt;@b.com');
    expect(html).toContain('a=1&amp;b=&quot;2&quot;');
  });

  it('tells the user how to get help if the link cannot be opened', () => {
    const { text, html } = buildPasswordResetEmail('a@b.com', link);
    const help = 'ask an administrator of your company to send you a sign-in link from the Project team screen';
    expect(text).toContain(help);
    expect(html).toContain(help);
  });
});
