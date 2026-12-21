import { buildInvitationEmail } from './invitation-email';

describe('buildInvitationEmail', () => {
  const link = 'https://m4os.com/accept-invitation?token=abc123';

  it('names the product and invited address and includes the full link in both parts', () => {
    const { subject, text, html } = buildInvitationEmail('a@b.com', link);
    expect(subject).toBe("You're invited to M4OS");
    expect(text).toContain('M4OS');
    expect(text).toContain('a@b.com');
    expect(text).toContain(link);
    expect(html).toContain(`href="${link}"`);
    expect(html).toContain('<strong>a@b.com</strong>');
  });

  it('states the destination host and the 7-day validity', () => {
    const { text } = buildInvitationEmail('a@b.com', link);
    expect(text).toContain('opens m4os.com');
    expect(text).toContain('valid for 7 days');
  });

  it("includes the inviter's message only when there is one, escaped in the HTML part", () => {
    expect(buildInvitationEmail('a@b.com', link).text).not.toContain('Message from');
    expect(buildInvitationEmail('a@b.com', link, '   ').text).not.toContain('Message from');
    const { text, html } = buildInvitationEmail('a@b.com', link, 'Welcome <script>x</script>');
    expect(text).toContain('Message from the person who invited you: Welcome <script>x</script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Welcome &lt;script&gt;x&lt;/script&gt;');
  });

  it('escapes HTML in the address and link', () => {
    const { html } = buildInvitationEmail('<x>@b.com', 'https://m4os.com/a?t=1&b="2"');
    expect(html).not.toContain('<x>');
    expect(html).toContain('&lt;x&gt;@b.com');
    expect(html).toContain('t=1&amp;b=&quot;2&quot;');
  });
});
