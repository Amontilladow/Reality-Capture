# M4OS BI: load-test plan and local results (Phase 4, S1)

Date: 26 December 2026. Tool: `infrastructure/staging/superset/load_test.py`. No load was sent to Render staging or anywhere external.

## 1. Profiles

1. `LOAD_PROFILE=legacy` (default): the earlier 1, 4 and 8 worker test; behaviour unchanged (re-run locally: 0 errors at 1, 4 and 8 workers). The monitor no longer counts its own database session.
2. `LOAD_PROFILE=vu`: virtual users at levels 8, 12, 20 and 30 (`LOAD_LEVELS`), each loading dashboards with browser-like parallel chart requests (`LOAD_BROWSER_PARALLEL`, default 6) and think time (`LOAD_THINK_*`). Scenarios: cold (cache bypassed), warm (cache primed), mixed (`LOAD_MIXED_COLD_SHARE`, default 20 percent cold), refresh (all users force-refresh together). Reports average, p50, p95, max for dashboards and charts, charts per second, errors, connections refused at the role limit, peak reader sessions, stale-connection repeats (counted separately), and WITHIN or EXCEEDS against working targets (`LOAD_TARGET_P95_S` 10 s, error rate 0). JSON report via `LOAD_REPORT_PATH`.

## 2. Local results (functional check only)

Setup: Superset 6.1.0, one gunicorn worker with 4 threads, local PostgreSQL 16, synthetic data, 4 dashboards (12, 9, 12 and 15 charts), 20 s windows.

1. Run 1, think time scaled to 5 percent (very aggressive): cold dashboard p95 3.8, 6.0, 10.8, 16.9 s at 8, 12, 20, 30 users; warm 1.3, 2.5, 4.7, 7.9 s; mixed up to 8.6 s at 30; refresh 4.2, 6.2, 9.9, 15.3 s. A handful of client-side connection errors (code 0), which were stale idle connections closed by the server.
2. Fix: the client now repeats once on a dropped idle connection and counts it separately.
3. Run 2 (think time 40 percent, after the fix): cold 8 users p95 4.7 s, 0 errors; cold 30 users p95 19.6 s, 0 errors (EXCEEDS the 10 s working target); refresh 8 users p95 5.2 s; refresh 30 users p95 20.5 s. No connection was refused at the 5-connection reader limit.

## 3. What it can prove

The test harness works end to end, errors are classified, and the single-worker configuration slows down roughly in proportion to concurrent uncached users, so uncached 30-user bursts are the risk case.

## 4. What it cannot prove

1. Absolute capacity: one local host with shared CPU, no Render instance size, no network latency.
2. Realistic data size: synthetic, small, one company's data.
3. Filters and user behaviour are not modelled beyond the dashboard load.
4. Entra mode: users are simulated with one database-mode login. Load through Entra needs a separate agreed authentication window.
5. The targets are working numbers, not agreed service levels.

## 5. Before any staging run

Needs written authorisation (S2). Run the same profile once against staging with the agreed window, instance size recorded, and compare against these local numbers only as a shape, not as capacity.

## Revision: external load runner (after the first staging run)

The first in-process run (`LOAD_PROFILE=vu` inside the Superset container) starved the single Gunicorn worker (one worker, four threads): Render's health check timed out, the container restarted and the buffered output was lost. No latency figures from that run are valid. The in-container `vu` profile is therefore refused unless `LOAD_ALLOW_IN_PROCESS=1` (local functional tests only). The legacy profile that runs at container start is unchanged.

**Architecture.** `infrastructure/staging/superset/load_runner.py` runs in a separate process (a laptop, CI shell or temporary one-off job), reaches Superset over HTTP only (`LOAD_BASE_URL`, no default), and reuses the virtual-user code of `load_test.py`, so the browser model and cold / warm / refresh behaviour stay the same. The Superset app is not imported and nothing is added to the Superset image.

1. Pre-flight: three successful `/health` probes and a login, otherwise nothing is generated.
2. Guard: a probe thread calls `/health` every 3 s with Render's own 5 s limit; two consecutive failures abort the run at once.
3. Incremental: levels 4, 8, 12, 20, 30 (ascending, enforced); per level the scenarios cold, warm, refresh (mixed optional). The test stops at the first instability: guard abort, error rate above 5 %, dashboard p95 above 30 s, any request timeout, or no completed dashboard. The 10 s target is only a WITHIN / EXCEEDS label.
4. Output: one JSON line per level and scenario, flushed and fsynced to `LOAD_REPORT_PATH` (default `load_report.jsonl`) before the next run starts. Fields: dashboard and chart p50 / p95 / max, successful and failed requests, HTTP status codes, peak concurrent requests, duration, health-probe statistics, UTC start and end.
5. Superset CPU, memory and restart events are not visible from outside Render. Read them for each row's `started_at` to `ended_at` window with Render metrics and events; client-side hints are `health.failures` and request errors.
6. Database connection utilisation is not measured by the external runner (it has no database access). Refusals at the connection limit are counted (`refused_at_connection_limit`); the peak of active reader sessions stays a legacy-profile measurement.

Run (example, from a separate host): `LOAD_BASE_URL=https://m4os-superset.onrender.com SUPERSET_VIEWER_PASSWORD=... python load_runner.py` (add `LOAD_DRY_RUN=1` to log in and probe without generating load). Local checks: `python load_runner_tests.py` (mock Superset, 16 checks). No Gunicorn, plan, connection-limit or Entra setting is changed by this revision.
