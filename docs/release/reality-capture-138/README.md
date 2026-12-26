# Release runbook: Reality Capture (migration 138)

**Merging this branch into `main` is the production release.** Render auto-deploys `main`, and the API's
pre-deploy step runs migration 138. Do not merge until you intend both. Only the product owner approves.

## What the migration does

Adds columns (`captures.origin`, `drawings.camera_map`, `bim_models.building_id` / `level_id`,
`capture_points.model_id`), one table (`plan_registrations`) and one index. It sets `origin` on existing
evidence photos and `camera_map` on plans that already have camera pins. It removes no row, column or file and
does not touch object storage. It runs in one transaction with `lock_timeout = 5s`: if it fails, nothing changes
and the deploy stops with the previous release still serving.

It runs only from the API's pre-deploy command (`node apps/api/dist/database/run-migrations.js`), not at API
startup. The release needs no new environment variable, external service, storage bucket or manual database step.

## What has been checked, and what has not

Local rehearsal on a production export taken 25 Dec 2026 10:57 UTC (PostgreSQL 16.16): every record identical
through migrate, re-run and rollback. **This is not a production verification.** Production itself has not been
migrated or checked. Steps 1, 2 and 4 below are the production checks and are still outstanding.

## 1. Backup (before merging)

1. Pick a quiet window, so that the before and after counts are comparable.
2. Render dashboard > `engineeringos-db` > Recovery: create an on-demand export and **download it**.
3. Write down the current time (UTC). This is the point-in-time recovery target. Confirm the recovery
   window shown in the dashboard covers it.
4. Write down the commit currently live: `https://www.m4os.com/version.json`.
5. Render dashboard > `engineeringos-api` > Shell. Create `/tmp/snapshot.js` with the contents of
   [`snapshot.js`](snapshot.js) (`cat > /tmp/snapshot.js <<'END'`, paste, `END`), then run:

       cd /app/apps/api && node /tmp/snapshot.js

   **Copy the output and save it on your own computer.** The shell's `/tmp` is lost on deploy.

## 2. Rehearse on the export (before merging)

Use a **fresh** export from step 1. In a checkout of this branch, with PostgreSQL 16 running locally, `psql`,
`pg_restore` and `dropdb` on PATH, and `pnpm --filter api build` done:

    PGSUPERPASSWORD=... PGPORT=5432 OUT=./rehearsal-report bash docs/release/reality-capture-138/rehearse.sh <export.dir.tar.gz>

It only reads the export. In a throwaway local database it records the export time and PostgreSQL version,
lists a photo and attachment inventory, takes checksums, proves that a held lock stops the migration with nothing
changed, applies the migration with the release runner, compares every record, checks the evidence
classification, re-runs it and runs the schema rollback. It connects to localhost only.

To tie the export to production, the table lines in `OUT/before.txt` must match the "before" snapshot saved in
step 1 (point 5). A difference means someone worked between the export and the snapshot: explain it or export again.

`report.md` and `report.json` in `OUT` hold the result, also when a step fails. **Do not merge unless the result
is PASS and the exit code is 0.** Exit code 70 means the checks passed but something was not cleaned up: remove
what the message names. The export and the report folder concern real data: delete them when finished.

`test-rehearse.sh` tests the script itself with made-up data. Tested on Linux only. It has **not** been run in
Git Bash on Windows.

## 3. Deployment sequence

**Deploy in this order: API, then IFC service, then website.** Render deploys each service separately. The IFC
service needs no new column, so it may briefly run the old code against the new API and schema.

- Old website on the new API works. It sends no capture `origin`, so the API recognises form and record page
  photos when they are linked. This also covers browser tabs left open across the release.
- New website on the old API does not: it rejects photo uploads on issues and QA/QC records and camera map plan
  uploads, and BIM + Reality does not load. The same happens if the migration fails but the website deploys.

1. CI green; export downloaded; rehearsal passed; time and live commit written down; "before" snapshot saved.
2. Render > `engineeringos-web` > Settings **and** `engineeringos-ifc-service` > Settings: set **Auto-Deploy to
   Off** on both. Check that both show Off before the next step, and leave them Off until their manual deploys.
   (`render.yaml` sets no auto-deploy value; if you sync the Blueprint in between, check them again.)
3. Merge the pull request (quiet hour, nothing else queued on `main`).
4. `engineeringos-api` pre-deploy log shows `RUN   138_reality_capture.sql`, `OK    138_reality_capture.sql` and
   `1 migration(s) applied successfully.` No other file shows `RUN`. **If it fails, stop:** the old API and old
   website keep serving and the database is unchanged.
5. Wait until the API deploy is Live and `/api/v1/health/ready` returns `"status":"ok"`.
6. `engineeringos-ifc-service` > Manual Deploy > Deploy latest commit. Wait until Live; its log shows no start-up
   error.
7. `engineeringos-web` > Manual Deploy > Deploy latest commit. Wait until Live.
8. Set Auto-Deploy back to **On** on both. Check `engineeringos-ai-service` is Live.
9. The GitHub "Post-deploy health check" may fail because the website deployed late: re-run it.

Expected impact: no planned downtime; the previous API serves until the new one is healthy. The migration
locks `captures`, `drawings`, `bim_models`, `locations`, `issue_captures`, `qaqc_captures` and `capture_points`,
and blocks writes to the tables the new foreign keys point at (`companies`, `projects`, `users`, `buildings`,
`levels`), until it commits (about 0.1 s locally with 100,000 captures).

### If the migration hits the lock timeout

Each lock is waited for at most 5 seconds. While it waits, new queries on that table queue behind it, and
queries already running on tables it has locked wait until it gives up.

- **How it looks:** the pre-deploy step fails and the log shows `Migration failed:` with
  `canceling statement due to lock timeout` (code `55P03`). The deploy stops, the old API keeps serving and the
  database is unchanged. The website and IFC service are not touched because their Auto-Deploy is Off.
- **Find the blocker** (read-only), in the API shell:

      cd /app/apps/api && node -e 'const p=require("postgres");const s=(p.default||p)({host:process.env.DB_HOST,port:+process.env.DB_PORT||5432,database:process.env.DB_NAME,username:process.env.DB_MIGRATOR_USER||process.env.DB_USER,password:process.env.DB_MIGRATOR_PASSWORD||process.env.DB_PASSWORD,ssl:require("./dist/database/pg-ssl.js").buildPgSsl({ssl:process.env.DB_SSL,mode:process.env.DB_SSL_MODE,caCert:process.env.DB_CA_CERT})});s`SELECT pid,usename,state,now()-xact_start AS open_for FROM pg_stat_activity WHERE datname=current_database() AND xact_start < now()-interval \x275 seconds\x27 ORDER BY xact_start`.then(r=>console.log(r)).finally(()=>s.end())'

- **Retry:** wait until that transaction has finished (usually a report, export or import), then
  `engineeringos-api` > Manual Deploy > Deploy latest commit. Do not raise the timeout or end sessions to force
  it through. Continue from step 4 once it passes.

## 4. Smoke test and verification

- [ ] `https://engineeringos-api.onrender.com/api/v1/health/ready` returns `"status":"ok"`.
- [ ] `https://www.m4os.com/version.json` shows the merge commit.
- [ ] Run the snapshot again (create the file again; the container is new). Every line must match the
      "before" output. A higher count with a different checksum means someone worked in between: check the
      new records. **A lower count is a stop: go to rollback.**
- [ ] Issues: open an existing issue (attachments and photos open); create a test issue with a photo.
- [ ] QA/QC: add a photo to a test record; it opens on the record and does not appear in the captures list.
- [ ] Documents and Drawings: open a drawing and check its approval/release history.
- [ ] Reality Capture > Captures: existing captures are listed; upload one.
- [ ] Captures > Camera map: plans that had camera pins are listed, pins in place. A plan without pins is
      not listed, the hint counts it, and "Add existing floor plan" adds it.
- [ ] BIM + Reality: open a model. In the browser's Network tab, filter `unpkg`: no requests.
- [ ] Register one floor plan with three points and check that "stand at camera" lands where expected.
- [ ] Delete a throwaway floor plan (the action that returned an error before this release).
- [ ] Phone browser: open Captures and BIM + Reality.
- [ ] API logs: no new 500 errors for 30 minutes.

## Evidence photos the migration cannot classify

`evidence-report.js` counts them and lists ids (read-only; run it like the snapshot). The QA/QC record page
used to upload photos with no title, so any uploaded before the migration runs stay in the library until
reclassified. The 25 Dec export had none; run the report again on the fresh export, because more can be added
until the release. Nothing is changed automatically. These photos are ordinary `captures` rows linked through
`qaqc_captures`: reclassifying changes only `origin`, never the link or the file. After the release, and only for ids the owner has reviewed and approved (categories B and F):

    BEGIN;
    UPDATE captures SET origin = 'qaqc_evidence' WHERE id IN (<approved ids>) AND origin = 'site';
    COMMIT;

Use `'issue_evidence'` for a category F photo that matches an issue. Keep the id list; setting `origin` back
to `'site'` reverses it. Categories C, D, E and G are left as they are.

## 5. Rollback

Rollback is not automatic. A failed migration needs none. The levels below are for problems found after a
successful release.

**Level 1: previous code, keep the new schema (preferred).** In Render, set Auto-Deploy Off on the website and
IFC service, then redeploy the commit written down in step 1 in this order: `engineeringos-web`,
`engineeringos-ifc-service`, `engineeringos-api` (the reverse of release). Keep the schema. Then revert the merge
on GitHub. The schema change is additive and the old migration runner ignores it. Tested locally: the previous
API reads data and uploads captures against the new schema. Under the old code, evidence photos appear in the
capture list again, and raw import messages stored by older versions are shown again.

**Level 2: also remove the schema (only with the owner's approval).** Only after level 1. This discards any
floor-plan registrations, model building/level settings, camera-map choices and capture origins made since
the release. No capture, drawing or model is removed. In the database shell:

    BEGIN;
    DROP TABLE plan_registrations;
    DROP INDEX uq_capture_points_pose;
    ALTER TABLE capture_points DROP COLUMN model_id;
    ALTER TABLE bim_models DROP COLUMN building_id, DROP COLUMN level_id;
    ALTER TABLE drawings DROP COLUMN camera_map;
    ALTER TABLE captures DROP COLUMN origin;
    DELETE FROM _migrations WHERE filename = '138_reality_capture.sql';
    COMMIT;

**Level 3: restore the database (data loss or corruption only, owner sign-off).** Point-in-time recovery to
the time written down, following `docs/INCIDENT_AND_RECOVERY_RUNBOOK.md`. Everything entered after that time
is lost, so prefer restoring into a new instance and copying back only what is missing.
