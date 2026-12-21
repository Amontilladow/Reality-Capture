// Password-reset email content. Kept separate from EmailService so it can be
// unit-tested without SMTP.
//
// Why this is more than one line of text: corporate mail filters (Microsoft 365,
// Google Workspace) quarantine short, unbranded messages that carry a single
// login-style link from a young sender domain. The message therefore identifies
// the product and the requested account, shows the destination host in plain
// text, explains why it was sent and what to do if it is unexpected, and is sent
// as matching plain-text and HTML parts.

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface PasswordResetEmailContent {
  subject: string;
  text: string;
  html: string;
}

export function buildPasswordResetEmail(to: string, resetLink: string): PasswordResetEmailContent {
  let host = 'm4os.com';
  try {
    host = new URL(resetLink).host;
  } catch {
    // keep the default; the link itself is still included in full
  }

  const subject = 'Reset your M4OS password';

  const text = [
    'M4OS (RealityCapture)',
    '',
    `Someone asked to reset the password for the M4OS account registered to ${to}.`,
    '',
    'To choose a new password, open this link. It is valid for 1 hour and can be used once:',
    resetLink,
    '',
    `The link opens ${host}. M4OS will never ask you for your current password by email.`,
    '',
    'If you did not ask for this, ignore this message. Your password stays unchanged.',
    'If you cannot open the link, ask an administrator of your company to send you a sign-in link from the Project team screen.',
    '',
    'This is an automated message from M4OS. Please do not reply to it.',
  ].join('\n');

  const safeLink = escapeHtml(resetLink);
  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;">
      <tr><td style="padding:24px 24px 8px 24px;font-size:18px;font-weight:bold;">M4OS <span style="font-weight:normal;color:#6b7280;">(RealityCapture)</span></td></tr>
      <tr><td style="padding:8px 24px;font-size:15px;line-height:22px;">
        <p style="margin:0 0 12px 0;">Someone asked to reset the password for the M4OS account registered to <strong>${escapeHtml(to)}</strong>.</p>
        <p style="margin:0 0 16px 0;">To choose a new password, use the button below. The link is valid for 1 hour and can be used once.</p>
        <p style="margin:0 0 16px 0;"><a href="${safeLink}" style="display:inline-block;padding:12px 20px;background:#1d4ed8;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;">Choose a new password</a></p>
        <p style="margin:0 0 4px 0;font-size:13px;color:#6b7280;">If the button does not work, copy this address into your browser:</p>
        <p style="margin:0 0 16px 0;font-size:13px;word-break:break-all;"><a href="${safeLink}" style="color:#1d4ed8;">${safeLink}</a></p>
        <p style="margin:0 0 12px 0;font-size:13px;color:#6b7280;">The link opens ${escapeHtml(host)}. M4OS will never ask you for your current password by email.</p>
        <p style="margin:0 0 12px 0;font-size:13px;">If you did not ask for this, ignore this message. Your password stays unchanged.</p>
        <p style="margin:0 0 12px 0;font-size:13px;">If you cannot open the link, ask an administrator of your company to send you a sign-in link from the Project team screen.</p>
      </td></tr>
      <tr><td style="padding:8px 24px 24px 24px;font-size:12px;color:#9ca3af;">This is an automated message from M4OS. Please do not reply to it.</td></tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}
