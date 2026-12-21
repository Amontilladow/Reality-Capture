// Invitation email content. Kept separate from EmailService so it can be
// unit-tested without SMTP. Built like the password-reset email (see
// password-reset-email.ts for why: corporate mail filters quarantine short,
// unbranded messages that carry one login-style link).

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface InvitationEmailContent {
  subject: string;
  text: string;
  html: string;
}

export function buildInvitationEmail(to: string, acceptLink: string, personalMessage?: string | null): InvitationEmailContent {
  let host = 'm4os.com';
  try {
    host = new URL(acceptLink).host;
  } catch {
    // keep the default; the link itself is still included in full
  }
  const note = personalMessage?.trim() || null;

  const subject = "You're invited to M4OS";

  const text = [
    'M4OS (RealityCapture)',
    '',
    `You have been invited to join your team's M4OS workspace as ${to}.`,
    ...(note ? ['', `Message from the person who invited you: ${note}`] : []),
    '',
    'To set up your account, open this link. It is valid for 7 days:',
    acceptLink,
    '',
    `The link opens ${host}. M4OS will never ask you for a password by email.`,
    '',
    'If you were not expecting this invitation, ignore this message. No account is created until you accept.',
    '',
    'This is an automated message from M4OS. Please do not reply to it.',
  ].join('\n');

  const safeLink = escapeHtml(acceptLink);
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;">
      <tr><td style="padding:24px 24px 8px 24px;font-size:18px;font-weight:bold;">M4OS <span style="font-weight:normal;color:#6b7280;">(RealityCapture)</span></td></tr>
      <tr><td style="padding:8px 24px;font-size:15px;line-height:22px;">
        <p style="margin:0 0 12px 0;">You have been invited to join your team's M4OS workspace as <strong>${escapeHtml(to)}</strong>.</p>
        ${note ? `<p style="margin:0 0 12px 0;padding:12px;background:#f4f5f7;border-radius:6px;">Message from the person who invited you: ${escapeHtml(note)}</p>` : ''}
        <p style="margin:0 0 16px 0;">To set up your account, use the button below. The link is valid for 7 days.</p>
        <p style="margin:0 0 16px 0;"><a href="${safeLink}" style="display:inline-block;padding:12px 20px;background:#1d4ed8;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;">Set up my account</a></p>
        <p style="margin:0 0 4px 0;font-size:13px;color:#6b7280;">If the button does not work, copy this address into your browser:</p>
        <p style="margin:0 0 16px 0;font-size:13px;word-break:break-all;"><a href="${safeLink}" style="color:#1d4ed8;">${safeLink}</a></p>
        <p style="margin:0 0 12px 0;font-size:13px;color:#6b7280;">The link opens ${escapeHtml(host)}. M4OS will never ask you for a password by email.</p>
        <p style="margin:0 0 12px 0;font-size:13px;">If you were not expecting this invitation, ignore this message. No account is created until you accept.</p>
      </td></tr>
      <tr><td style="padding:8px 24px 24px 24px;font-size:12px;color:#9ca3af;">This is an automated message from M4OS. Please do not reply to it.</td></tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}
