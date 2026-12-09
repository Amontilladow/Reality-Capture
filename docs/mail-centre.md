# Mail Centre (`/mail`)

Per-user email workspace inside M4OS: Microsoft 365 (Microsoft Graph), Gmail and any IMAP/SMTP mailbox. Built natively in the API and web app; no third-party mail server is deployed.

## Status

Feature-flagged **off**. Nothing is visible and every `/mail` API route answers 404 until `MAIL_CENTRE_ENABLED=true`. Migration 114 is **staged** at `apps/api/src/modules/mail/pending-migration/114_mail_centre_accounts.sql` (the repository guards forbid files above the ceiling in `migrations/` and any staged folder under `database/`), so it does not run on any deploy. To release it, in one reviewed commit: move it to `migrations/` and raise `APPROVED_MIGRATION_CEILING` to 114.

## How it works

1. `mail_accounts` (migration 114): one row per connected mailbox, owned by `(company_id, user_id)`, several per user. RLS on `company_id`. Secrets (OAuth tokens or an IMAP password) are AES-256-GCM encrypted with `CredentialEncryptionService`. No mail content is stored; mail is read live from the provider.
2. Every account lookup is `WHERE id = :id AND user_id = :caller` inside the caller's tenant. An id that is not the caller's is a **404**, so other users' accounts are not revealed. The caller's ids come only from the verified JWT. There is no administrator route and no role check that widens access: a company admin cannot read an employee's mailbox.
3. Microsoft 365: OAuth code flow to Microsoft Graph (delegated `Mail.ReadWrite`, `Mail.Send`, `offline_access`, `openid`, `email`, `profile`). Refresh tokens rotate and are re-stored. A revoked grant returns **409** `MAIL_AUTHORIZATION_REQUIRED` (never 401, which the web client treats as "sign in again").
4. Gmail and other mailboxes: IMAP (993 TLS or 143 STARTTLS) and SMTP (465 TLS or 587 STARTTLS) with an app password. Host names go through an SSRF guard: public addresses only, mail ports only, the validated address is the one connected to, TLS 1.2+ with certificate verification.
5. Message HTML is shown only in an iframe with an empty `sandbox` and a CSP that blocks all network access (no tracking pixels, no remote content, no scripts).
6. Disconnect deletes the stored credentials (that is what ends M4OS's access). It does not revoke the grant at Microsoft or Google; the user can remove the app in their Microsoft account (My Apps) or Google account.

## Environment variables (API)

| Variable | Purpose |
|---|---|
| `MAIL_CENTRE_ENABLED` | `true` turns the feature on. Default `false`. |
| `MAIL_MICROSOFT_CLIENT_ID`, `MAIL_MICROSOFT_CLIENT_SECRET` | New Entra app registration (not `MICROSOFT_OAUTH_*`). |
| `MAIL_MICROSOFT_TENANT` | `organizations` (default, work/school accounts) or a tenant id. |
| `MAIL_MICROSOFT_REDIRECT_URI` | Must equal the Entra redirect URI: `https://api.m4os.com/api/v1/mail/microsoft/callback`. |

Existing: `CREDENTIAL_ENCRYPTION_KEY` (already required) encrypts the stored secrets. Losing it makes stored mail credentials unreadable (users reconnect).

## Entra setup (operator)

1. Entra admin center, App registrations, new registration, "Accounts in any organizational directory". Web redirect URI as above.
2. API permissions (delegated, Microsoft Graph): `Mail.ReadWrite`, `Mail.Send`, `offline_access`, `openid`, `email`, `profile`. These are not application permissions.
3. Create a client secret; set the two `MAIL_MICROSOFT_*` values in the Render dashboard (never in the repository).
4. Whether a tenant needs administrator consent is decided by that tenant's user-consent policy. **Not verified**; test with one real tenant before announcing.

## Migration

`114_mail_centre_accounts.sql`: creates `mail_accounts`, indexes, RLS policy. Additive. Manual rollback: `DROP TABLE mail_accounts;` (untested on production data). Release = move the file to `migrations/` and raise the ceiling to 114 (the deploy that contains that commit runs it).

## Dependencies added (API)

`imapflow`, `mailparser` (and `@types/mailparser`). `nodemailer` was already present.

## Static site

`render.yaml` adds a rewrite and `X-Robots-Tag: noindex` for `/mail` and `/mail/*` (so a refresh or the OAuth return works). This is a blueprint change; sync it before enabling the flag.

## Known limits

1. IMAP list view has no body preview (it would need a body fetch per message).
2. IMAP search uses the server's text search; Microsoft search cannot be combined with sort or filters (unread/starred are applied to the returned page).
3. Compose is plain text with quoted original; no rich-text editor yet.
4. Gmail OAuth (API) is not used: reading Gmail through OAuth needs Google restricted-scope verification and an annual third-party security assessment. Gmail is connected through IMAP with an app password, which a Workspace administrator can disable.
5. Mail is fetched live on each action; there is no background sync and no offline cache.

## Tests

`apps/api/src/modules/mail/mail.isolation.pg.spec.ts` runs only against a disposable local Postgres (see the header; set `MAIL_PG_URL` as `app_user` and `MAIL_PG_ADMIN_URL`; database name must contain `scratch` or `test`). `mail-host-guard.spec.ts` and `MailBody.test.tsx` run in the normal suites.
