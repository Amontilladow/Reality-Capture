# M4OS Engineering Morning Brief: design proposal (not implemented)

Status: proposal only. Nothing is built. Recipient at launch: Moe only. No WhatsApp.

## 1. What the existing code offers (verified in `apps/api/src`)

1. **Queue**: `@nestjs/bull` queues are registered per feature (for example `notification-email` in `notifications.module.ts`, with 3-attempt exponential retry settings and `removeOnComplete/Fail: 100`). A processor (`notification-email.processor.ts`) delivers one email per job.
2. **Mail**: `EmailService` (`modules/email/email.service.ts`) wraps nodemailer SMTP (`SMTP_HOST/USER/PASSWORD/FROM`) and exposes `send(to, subject, text, html)`. It throws if SMTP is not configured.
3. **Schedule**: `@nestjs/schedule` is already active (`ScheduleModule.forRoot()`); there are several `@Cron` jobs (for example every 5 minutes for issue reminders).
4. Conclusion: the brief can be built **with no new service**: one new Nest module, one `@Cron`, one Bull job, the existing `EmailService`. No Redis, worker or browser is added.

## 2. Proposed design

1. Module `engineering-brief` with a scheduler (`@Cron('30 6 * * *', { timeZone: 'Asia/Dubai' })`), a Bull queue `engineering-brief` and a processor, mirroring the notification-email pattern.
2. Switches, all off by default: `ENGINEERING_BRIEF_ENABLED=false`, `ENGINEERING_BRIEF_RECIPIENT=<Moe's address>` (a single address; the code refuses a list in this phase), `ENGINEERING_BRIEF_COMPANY_ID`.
3. Data: the same KPI definitions as `BI_KPI_SPECIFICATION.md`, read through the tenant-scoped database service (`withTenant(companyId, ...)`) so existing row-level security applies. The KPI SQL is shared with the staging views through one tested query file so the email and the dashboards cannot drift apart.
4. Content (one screen, no attachments): active projects; drawing approval summary (current, consultant approved); approved but unreleased drawings (with the top five oldest, drawing number and project only); M4-released drawings; overdue RFIs; critical and overdue issues; import failures in the last 24 hours (counts only, no file names or error text). Consultant approval and M4 release appear on separate lines.
5. Footer: "Data as of <query time, Dubai>"; a line stating it is a point-in-time email, not a live view; link to the dashboard.
6. Reliability: one job per company per Dubai date (job id `brief:<date>`, so a restart cannot send twice); Bull retries as for notifications; a failure writes a log line and a row in an audit table; skipped silently only when the switch is off.
7. Privacy: no assignee names, no file names, no document content.

## 3. Pre-conditions and approval gates

1. Separate branch and separate approval before any email is sent (as instructed).
2. SMTP credentials already exist in production; staging has none, so a staging dry run would render the email to the log and not send it.
3. The first send would be to Moe only, after a rendered preview is reviewed.
4. Estimated build: 1 module, about 400 lines with tests; no infrastructure cost.
