# Pending migrations (not executed)

Files here are reviewed but inert. The migration runner only reads apps/api/src/database/migrations, and migrations above APPROVED_MIGRATION_CEILING are held (see apps/api/src/database/migration-selection.ts).

## 109_caldav_calendar_provider.sql
Needed by the CalDAV calendar adapter (adds workforce_calendar_integrations.provider_config, makes token_expires_at nullable). Additive; existing Google and Outlook rows are untouched.

To release it (needs the owner's explicit approval, and a deploy): move the file into apps/api/src/database/migrations, raise APPROVED_MIGRATION_CEILING to 109 and update migration-selection.spec.ts, then set CALDAV_ENABLED=true on the API service. Until then CalDAV shows as "not set up yet" and cannot be connected.
