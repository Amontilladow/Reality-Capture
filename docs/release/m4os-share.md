# M4OS Share: release note

Browser-to-browser file sharing at `/share` on the web app, end-to-end encrypted, with an optional stored copy so a link keeps working after the sender closes the tab.

## What runs where
1. **Live transfers** (anyone, no account): files go directly between browsers over WebRTC. The API relays only the encrypted connection handshake (`/api/v1/share/rooms/*`, Server-Sent Events). Nothing is stored. No size limit.
2. **Stored transfers** (signed-in senders only): the browser encrypts each file before upload and uploads it to the existing R2 bucket under `p2p-shares/<company_id>/<share_id>/` (multipart, presigned PUTs). Recipients need only the link. Limits, enforced server-side: **3 GB per share, 20 GB live per user, deleted after 15 days**. Unfinished uploads are removed after 24 hours.
3. **Encryption**: the 128-bit key lives only in the link's `#fragment` (`/share#m4s=<id>.<key>`), which browsers never send to a server, and is removed from the address bar on arrival. The API and R2 hold only ciphertext and sizes; file names live inside the encrypted manifest. The DTLS fingerprints of live connections travel inside the encrypted handshake, so a compromised server or relay cannot read or alter files.
4. No new Render service. Signaling rooms are in the API's memory, which is correct for its current single instance. Scaling the API to several instances would need a shared pub/sub (Redis) for rooms.

## Migration
Migration 113 (`share_transfers`, one new table with the standard `tenant_isolation` and `system_bypass` RLS policies) is in `apps/api/src/database/migrations/`, and `APPROVED_MIGRATION_CEILING` is raised to 113, so the pre-deploy runner applies it on the next deploy. It is additive: no existing table or data is touched. Rollback: `docs/security/rollback/113_down.sql`.

## Deployment steps
1. Merge. The Blueprint auto-syncs from `main`: the API deploys (pre-deploy runs migration 113) and the static site gains the `/share` rewrite and its noindex header.
2. R2 (recommended backstop): add a lifecycle rule expiring objects under `p2p-shares/` after 16 days, in case the hourly cleanup is ever down for long.
3. R2 CORS: no change expected. The browser PUTs parts (already allowed for vault uploads) and GETs objects with `fetch` (already used by the BIM viewer). If stored uploads fail in production with a CORS error, allow PUT and GET from `https://www.m4os.com`.
4. Optional TURN relay for strict networks: set `SHARE_TURN_URLS` plus `SHARE_TURN_SECRET` (coturn) or `SHARE_TURN_USERNAME` and `SHARE_TURN_CREDENTIAL` on `engineeringos-api`. Without it, about 1 in 10 live transfers cannot connect; stored transfers are unaffected.
5. Smoke test: sign in, open `/share`, send a small file with "Keep the link working" ticked, wait for "You can close this tab", open the link in a private window and download. Then delete it under "Links that keep working".

## Cost
Live transfers cost nothing. Stored transfers use R2 at about $0.015 per GB-month, egress free. The quota caps exposure at users × 20 GB; typical use is cents to a few dollars a month.

## Verified
1. API: 1,770 Jest tests (including new share tests: limits, quota, ownership, size verification, public lookup, cleanup, relay tokens).
2. Web: unit tests for the encryption layout (asserted equal to the API constants), sealing, link parsing, and streaming decryption across record boundaries.
3. End to end on a local stack (real API, real Postgres with the API connected as the RLS-subject `app_user`, migrations 001 to 113 from scratch, S3-compatible test server): stored share (40 MB plus small and empty files) downloaded intact after the sender's tab closed; list and delete removed every object and the link then returned 404; live share transferred intact; quota (seventh 3 GB share refused at 18 GB used), the 3 GB cap and anonymous-create (401) enforced.
4. Not yet verified: Safari and Firefox, real R2 (multipart and CORS), a TURN relay.
