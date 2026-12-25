# Release runbook: Reality Capture (migration 138)

**Merging this branch into `main` is the production release.** Render auto-deploys `main`, and the API's
pre-deploy step runs migration 138. Do not merge until you intend both. Only the product owner approves.

## What the migration does

Adds columns (`captures.origin`, `drawings.camera_map`, `bim_models.building_id` / `level_id`,
`capture_points.model_id`), one table (`plan_registrations`) and one index. It sets `origin` on existing
evidence photos and `camera_map` on plans that already have camera pins. It removes no row, column or file and
does not touch object storage. It runs in one transaction: if it fails, nothing changes and the deploy stops
with the previous release still serving.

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

## 2. Deployment checklist

- [ ] CI is green on the pull request.
- [ ] Export downloaded, time and live commit written down, "before" snapshot saved.
- [ ] No other unreleased change is queued on `main`.
- [ ] Someone is available for the next 30 minutes to verify.
- [ ] Merge the pull request.
- [ ] `engineeringos-api` pre-deploy log shows `RUN   138_reality_capture.sql`, `OK    138_reality_capture.sql`
      and `1 migration(s) applied successfully.` No other file shows `RUN`.
- [ ] `engineeringos-api`, `engineeringos-web`, `engineeringos-ifc-service` and `engineeringos-ai-service`
      deploys all show Live.

The website and the API deploy separately. For a few minutes a new page can talk to the old API; reload
after both show Live.

## 3. Post-deployment verification

- [ ] `https://engineeringos-api.onrender.com/api/v1/health/ready` returns `"status":"ok"`.
- [ ] `https://www.m4os.com/version.json` shows the merge commit.
- [ ] The GitHub "Post-deploy health check" run is green.
- [ ] Run the snapshot again (create the file again; the container is new). Every line must match the
      "before" output. A higher count with a different checksum means someone worked in between: check the
      new records. **A lower count is a stop: go to rollback.**
- [ ] Issues: open an existing issue; its attachments and evidence photos open.
- [ ] Documents and Drawings: open a drawing and check its approval/release history.
- [ ] Reality Capture > Captures: existing captures are listed. Evidence photos are not in the default list.
- [ ] Captures > Camera map: plans that had camera pins are listed, pins in place. A plan without pins is
      not listed, the hint counts it, and "Add existing floor plan" adds it.
- [ ] BIM + Reality: open a model. In the browser's Network tab, filter `unpkg`: no requests.
- [ ] Register one floor plan with three points and check that "stand at camera" lands where expected.
- [ ] Delete a throwaway floor plan (the action that returned an error before this release).
- [ ] API logs: no new 500 errors for 30 minutes.

## 4. Rollback

**Level 1: previous code, keep the new schema (preferred).** In Render, redeploy the commit written down in
step 1 on `engineeringos-api` and `engineeringos-web` (and the two other services if they misbehave), and
turn auto-deploy off until `main` is reverted. Then revert the merge on GitHub. The schema change is additive
and the old migration runner ignores it. Tested locally: the previous API reads data and uploads captures
against the new schema. Under the old code, evidence photos appear in the capture list again.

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
