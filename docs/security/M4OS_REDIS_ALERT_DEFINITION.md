# Operational alert: SECURITY_ALERT[redis-session-invalidation-failed]

Status: definition for owner approval. The repository contains no alerting integration (no log-platform, paging or chat configuration was found), so the alert must be created outside the code. Items marked OWNER are decisions or facts only you can supply; nothing has been created or sent.

## 1. What the event means
1.1 Emitted at ERROR level, exactly once per failed invalidation, by `SessionRevocationService.denyFutureAccess` after three attempts (delays 0, 150 and 400 ms) and by `SessionInvalidationService`. The log line contains the tag and the user id.
1.2 Meaning: the database change (deactivation or role change) is committed and is enforced by the database freshness check on the next request. The Redis deny-list and invalidate-before marker were not written, so other consumers of those keys (for example sockets, if the multi-instance gap R4 is open) may lag. It is a security-control degradation, not a data-loss event.
1.3 The exact tag is pinned by a unit test (`session-revocation.service.spec.ts`, "uses the exact alert tag"), so a rename fails the build.

## 2. Alert definition
2.1 Match: log message contains `SECURITY_ALERT[redis-session-invalidation-failed]`, source: API service, all instances.
2.2 Severity: High (page during business hours, notify out of hours). Escalate to Critical if three or more events occur in 15 minutes (probable Redis outage during deactivations).
2.3 Condition: one event triggers. Suppress duplicates for the same user id for 15 minutes.
2.4 Destination (recommended): the security on-call channel plus an email to the security owner. OWNER: name the platform (Render log stream target, a log service, or Slack) and the channel or address. Render log streaming and the receiving service require your approval to configure.
2.5 Owner (recommended): the Engineering Manager (you) as accountable owner, with a named deputy. OWNER: confirm names.
2.6 Response runbook: (a) confirm the user is inactive or demoted in the database; (b) check Redis health and restore it; (c) re-run the deactivation, which is idempotent and rewrites the Redis keys; (d) confirm the log shows no new event for that user; (e) record the incident.
2.7 Companion alerts recommended: Redis connection errors above a threshold, and `SESSION_CHECK_UNAVAILABLE` 503 rate above a threshold (database freshness lookup failing closed).

## 3. Delivery test (must pass before any rollout that includes the Redis invalidation retries)
3.1 Local, done: unit tests for retry then success, three attempts then one tagged ERROR, idempotency, tag equality; real-PostgreSQL matrix section 11 with Redis stopped (deactivation returns success, the database check still denies the next request).
3.2 Log-pipeline test on staging, synthetic user only, after you approve the destination: (a) stop or block staging Redis; (b) deactivate a synthetic user; (c) confirm the request returns success and the ERROR line appears in the log platform; (d) confirm the alert is delivered to the destination within 5 minutes and shows the tag; (e) restore Redis; (f) repeat the deactivation and confirm no new alert; (g) record screenshots and times as evidence.
3.3 Silence test: the rule must not fire on normal deactivations with Redis healthy (run five and confirm zero alerts).
3.4 Acknowledgement test: the owner or deputy acknowledges the alert and the on-call rotation receives it out of hours (one scheduled test per quarter).
3.5 Gate: no production rollout of the retry behaviour until 3.2 to 3.4 have passed and are attached to the Gate A package.
