import { registerAs } from '@nestjs/config';

// Mail Centre (/mail). Deliberately independent of MICROSOFT_OAUTH_* (the
// existing send-only integrations): a separate Entra app registration with
// Mail.ReadWrite, so existing connections are never affected.
export default registerAs('mail', () => ({
  // Feature flag. Off by default: every /mail route returns 404 until set to 'true'.
  enabled: process.env.MAIL_CENTRE_ENABLED === 'true',
  microsoft: {
    clientId: process.env.MAIL_MICROSOFT_CLIENT_ID ?? '',
    clientSecret: process.env.MAIL_MICROSOFT_CLIENT_SECRET ?? '',
    // 'organizations' = work/school accounts only. Set a tenant id to restrict to one organization.
    tenant: process.env.MAIL_MICROSOFT_TENANT ?? 'organizations',
    // Must exactly match a redirect URI on the Entra app, e.g.
    // https://api.m4os.com/api/v1/mail/microsoft/callback
    redirectUri: process.env.MAIL_MICROSOFT_REDIRECT_URI ?? '',
  },
}));
