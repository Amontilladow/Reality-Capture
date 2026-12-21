# Email delivery rollout (invitations, password reset, notifications)

## What changed (PR 235)
1. Invitations are now emailed, both new ones and re-issued ones. `UsersService.invite()` sends the accept link through `EmailService`, with an M4OS-branded message built like the password-reset email (`email/invitation-email.ts`). It counts as sent only when the mail server accepts it. On success the token is NOT returned to the inviting admin; `invitationSent` is `true`. If SMTP is unconfigured or the send fails, `invitationSent` is `false` and the token is returned as a manual-link fallback.
2. Accepting an invitation is unchanged: the token alone is enough, as on main. (An earlier version of this branch also asked the invitee to type their email address, but main's `GET /auth/invitation` already returns that address to anyone holding the link, so the extra field protected nothing and was dropped.)
3. Web: the project team invite says the email was sent (or shows the fallback link). Project invitations (`POST /projects/:id/invitations`) go through the same `invite()`, so they are emailed too.
4. No new dependency: the existing generic SMTP `EmailService` is reused, so the provider is purely configuration.

## Provider layering
Layer 1, now, transactional (invites, password reset, notifications): Resend over SMTP.
Layer 2, future, marketing and newsletters: BillionMail on its own VPS and its own subdomain. It is AGPLv3, so run it only as a separate service (SMTP or list import); never copy its code into this repo. Keep it on a different sending subdomain from transactional mail so campaign complaints cannot hurt invite deliverability. To point this app at it later, change only the four SMTP_* values.

## Steps for the operator (nothing below has been done)
1. Resend: create an account, add the sending domain `mail.m4os.com`, and add the DNS records Resend displays (SPF, DKIM, return-path) in Cloudflare as DNS-only (grey cloud). Wait until verified.
2. Add a DMARC record in Cloudflare: TXT `_dmarc.m4os.com` = `v=DMARC1; p=none; rua=mailto:<your address>`. Tighten to quarantine after a few weeks of clean reports.
3. Render dashboard, API service environment: `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=587`, `SMTP_USER=resend`, `SMTP_PASSWORD=<Resend API key>`, `SMTP_FROM=M4OS <noreply@mail.m4os.com>`. `FRONTEND_URL` must be the public web URL so links are correct.
4. If port 587 is blocked from the Render plan in use, Resend also accepts 465 (set `SMTP_PORT=465`) or 2587/2465.
5. Review and merge the PR, deploy, then verify.

## Verification after deploy
1. Invite a mailbox you control; confirm the email arrives, is not in spam, and the modal says it was emailed (no link shown).
2. Open the link and set up the account: expect it to be created in the pending-approval state (or approved, when a super admin assigned the position).
3. Reuse the link: expect "already used".
4. Run "Forgot password" for a test user; confirm that email arrives too.
5. Check Resend logs for bounces and the Gmail "show original" headers for SPF, DKIM and DMARC = pass.

## Known limits
Invite emails are sent inline, not through the notification queue, so a slow SMTP server delays the invite request. Acceptable at current volume; move to the queue if invites become bulk.
