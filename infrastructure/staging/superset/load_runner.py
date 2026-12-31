"""External load runner for the staging BI service (Phase 4 performance test). Runs OUTSIDE the Superset container.

Why: the first in-process run (virtual users inside the Superset container) starved its single Gunicorn worker, Render's health check
timed out and the container restarted, which also lost the buffered output. This runner generates the load from a separate process
(a laptop, a CI shell or a temporary one-off job), talks to Superset only over HTTP like a browser, and writes every result the moment
its run ends.

It reuses the virtual-user code of load_test.py (same dashboards, same browser model, same cold / warm / refresh behaviour), so results
stay comparable. Only `requests` is needed; the Superset app is NOT imported.

Safety design
  * Pre-flight: LOAD_PREFLIGHT_PROBES (default 3) successful GET /health probes and a login are required before anything is generated.
  * Guard: a background probe hits GET /health every LOAD_HEALTH_INTERVAL_S (default 3) with LOAD_HEALTH_TIMEOUT_S (default 5, the same
    limit Render's health check uses). LOAD_HEALTH_FAILS (default 2) consecutive failed probes abort the run immediately; users stop at
    once and no further level starts.
  * Incremental: levels run in ascending order (default 4,8,12,20,30); for each level the scenarios run in order (default cold,warm,refresh;
    "mixed" may be added). The run stops at the FIRST instability: health abort, error rate > LOAD_STOP_ERROR_RATE (default 0.05),
    dashboard p95 > LOAD_STOP_P95_S (default 30 s) or any timeout. The 10 s working target is only a label (WITHIN/EXCEEDS), not a stop.
  * Output: one JSON line per level/scenario is appended to LOAD_REPORT_PATH (default load_report.jsonl) and printed, flushed and fsynced
    before the next run starts. Each line carries started_at / ended_at (UTC) so Superset CPU, memory and restart events can be read
    from Render for exactly that window (Render metrics and events are not available from outside the platform; this runner does not
    guess them). Restart suspicion from the client side: health_failures > 0 or client errors on a previously healthy service.

Environment
  LOAD_BASE_URL (required, e.g. https://m4os-superset.onrender.com)   SUPERSET_VIEWER_PASSWORD (required for LOAD_USER=viewer, the default;
  user name SUPERSET_VIEWER_USER, default m4os_bi_viewer)   LOAD_USER=viewer|admin (admin: SUPERSET_ADMIN_USER / SUPERSET_ADMIN_PASSWORD)
  LOAD_LEVELS  LOAD_SCENARIOS  LOAD_DURATION_S (default 90)  LOAD_THINK_MIN_S / LOAD_THINK_MAX_S / LOAD_THINK_SCALE / LOAD_BROWSER_PARALLEL /
  LOAD_REQUEST_TIMEOUT_S / LOAD_MIXED_COLD_SHARE (as in load_test.py)  LOAD_TARGET_P95_S (10)  LOAD_DRY_RUN=1 (log in, list dashboards, probe
  health, generate nothing).  No password or token is ever printed. Synthetic data only; not predictive of production."""
import json, os, statistics, sys, threading, time
from datetime import datetime, timezone

LEVELS_DEFAULT = "4,8,12,20,30"; SCENARIOS_DEFAULT = "cold,warm,refresh"

def need_base():
    b = os.environ.get("LOAD_BASE_URL", "").strip()
    if not b: raise SystemExit("RUNNER | LOAD_BASE_URL is required (e.g. https://m4os-superset.onrender.com). The runner never defaults to a local port.")
    if "onrender.com" in b and "superset" not in b:
        raise SystemExit("RUNNER | refusing: the URL does not look like the staging Superset service.")
    return b.rstrip("/")

os.environ["LOAD_BASE_URL"] = need_base()
import requests                                    # noqa: E402  (after the base URL is fixed, because load_test reads it at import)
import load_test as lt                             # noqa: E402

def utc(): return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

class Health:
    """Probes GET /health from a separate thread for the whole run. Aborts the run when the service stops answering in time."""
    def __init__(self, abort, interval, timeout, fails_to_abort):
        self.abort, self.interval, self.timeout, self.limit = abort, interval, timeout, fails_to_abort
        self.reset(); self.stop = threading.Event(); self.reason = None
    def reset(self):
        self.probes = 0; self.failures = 0; self.consecutive = 0; self.max_ms = 0.0; self.lat = []
    def probe(self):
        t = time.time()
        try:
            ok = requests.get(f"{lt.BASE}/health", timeout=self.timeout).status_code == 200
        except requests.RequestException:
            ok = False
        dt = time.time() - t
        self.probes += 1; self.lat.append(dt); self.max_ms = max(self.max_ms, dt * 1000)
        if ok: self.consecutive = 0
        else:
            self.failures += 1; self.consecutive += 1
            if self.consecutive >= self.limit and not self.abort.is_set():
                self.reason = f"{self.consecutive} consecutive failed /health probes (timeout {self.timeout}s)"; self.abort.set()
        return ok
    def start(self):
        def loop():
            while not self.stop.wait(self.interval): self.probe()
        threading.Thread(target=loop, daemon=True).start()
    def snapshot(self):
        l = sorted(self.lat)
        return dict(probes=self.probes, failures=self.failures, max_ms=round(self.max_ms), p95_ms=round(lt.pct(l, .95) * 1000) if l else None)

def emit(path, row):
    line = json.dumps(row, sort_keys=True)
    print("RUNNER | " + line, flush=True)
    with open(path, "a") as f:
        f.write(line + "\n"); f.flush(); os.fsync(f.fileno())

def summarise(scenario, users, st, wall, started, ended, health, aborted, cache_note):
    dl, cl = sorted(st.dash), sorted(st.chart); n = len(cl); errs = sum(v for k, v in st.codes.items() if k != 200)
    ok_n = n - errs
    return dict(scenario=scenario, users=users, started_at=started, ended_at=ended, duration_s=round(wall, 1),
                dashboard_loads=st.loads, chart_requests=n, chart_ok=ok_n, chart_failed=errs, error_rate=round(errs / n, 4) if n else 1.0,
                http_codes={str(k): v for k, v in sorted(st.codes.items())}, timeouts=st.timeouts, refused_at_connection_limit=st.refused,
                stale_connection_repeats=st.retries, client_exceptions=st.exc, peak_concurrent_requests=st.peak_active,
                dashboard_p50_s=round(lt.pct(dl, .5), 2), dashboard_p95_s=round(lt.pct(dl, .95), 2), dashboard_max_s=round(dl[-1], 2) if dl else None,
                chart_p50_ms=round(lt.pct(cl, .5) * 1000), chart_p95_ms=round(lt.pct(cl, .95) * 1000), chart_max_ms=round(cl[-1] * 1000) if cl else None,
                charts_per_s=round(n / wall, 2) if wall else 0, health=health.snapshot(), aborted_by_health=aborted, cache=cache_note)

def instability(row, stop_err, stop_p95):
    why = []
    if row["aborted_by_health"]: why.append("health guard: " + str(row["aborted_by_health"]))
    if row["error_rate"] > stop_err: why.append(f"error rate {row['error_rate']} > {stop_err}")
    if row["dashboard_p95_s"] and row["dashboard_p95_s"] > stop_p95: why.append(f"dashboard p95 {row['dashboard_p95_s']}s > {stop_p95}s")
    if row["timeouts"]: why.append(f"{row['timeouts']} request timeouts")
    if not row["dashboard_loads"]: why.append("no dashboard completed")
    return why

def main():
    e = os.environ.get; path = e("LOAD_REPORT_PATH", "load_report.jsonl")
    levels = [int(x) for x in e("LOAD_LEVELS", LEVELS_DEFAULT).split(",")]; scenarios = [x.strip() for x in e("LOAD_SCENARIOS", SCENARIOS_DEFAULT).split(",")]
    if levels != sorted(levels): raise SystemExit("RUNNER | LOAD_LEVELS must be ascending (incremental test).")
    duration = float(e("LOAD_DURATION_S", "90")); target = float(e("LOAD_TARGET_P95_S", "10"))
    stop_err = float(e("LOAD_STOP_ERROR_RATE", "0.05")); stop_p95 = float(e("LOAD_STOP_P95_S", "30"))
    abort = threading.Event(); health = Health(abort, float(e("LOAD_HEALTH_INTERVAL_S", "3")), float(e("LOAD_HEALTH_TIMEOUT_S", "5")), int(e("LOAD_HEALTH_FAILS", "2")))
    # 1. pre-flight
    need = int(e("LOAD_PREFLIGHT_PROBES", "3"))
    for i in range(need):
        if not health.probe(): raise SystemExit(f"RUNNER | pre-flight failed: /health probe {i + 1}/{need} did not answer 200 within {health.timeout}s. Nothing was generated.")
        time.sleep(1)
    health.reset()
    if e("LOAD_USER", "viewer") == "viewer":
        if not e("SUPERSET_VIEWER_PASSWORD"): raise SystemExit("RUNNER | SUPERSET_VIEWER_PASSWORD is required for LOAD_USER=viewer")
        base = lt.login(e("SUPERSET_VIEWER_USER", "m4os_bi_viewer"), e("SUPERSET_VIEWER_PASSWORD"))
    else:
        base = lt.login(e("SUPERSET_ADMIN_USER", "m4os_bi_admin"), e("SUPERSET_ADMIN_PASSWORD", ""))
    dashes = lt.dashboards(base)
    if not dashes: raise SystemExit("RUNNER | no dashboards with chart queries found")
    print(f"RUNNER | target={lt.BASE} dashboards={len(dashes)} charts_per_dashboard={[len(d[2]) for d in dashes]} levels={levels} scenarios={scenarios} window={duration:.0f}s", flush=True)
    if e("LOAD_DRY_RUN") == "1": print("RUNNER | dry run: nothing generated", flush=True); return 0
    health.start()
    stopped = None
    try:
        for users in levels:                                           # incremental: lowest level first, all scenarios, then the next level
            for scenario in scenarios:
                health.reset()
                if scenario == "warm":                                  # prime once, then measure cache hits only (priming is not measured)
                    for _, _, qcs in dashes: lt.view_dashboard(base, qcs, True, lt.Stats(), 4, 60)
                st = lt.Stats(); started = utc(); t0 = time.time()
                lt.run_level(base, dashes, users, scenario, duration, st, None, abort)
                wall = time.time() - t0
                note = {"cold": "every request forced (no cache)", "warm": "primed, then cache reads", "mixed": "20% forced", "refresh": "all users force-refresh together"}.get(scenario, scenario)
                row = summarise(scenario, users, st, wall, started, utc(), health, health.reason, note)
                row["against_working_target"] = "WITHIN" if (row["dashboard_loads"] and row["dashboard_p95_s"] <= target and row["chart_failed"] == 0) else "EXCEEDS"
                why = instability(row, stop_err, stop_p95); row["instability"] = why
                emit(path, row)
                if why: stopped = f"users={users} scenario={scenario}: " + "; ".join(why); break
            if stopped: break
    finally:
        health.stop.set()
    print("RUNNER | " + (f"STOPPED at first instability: {stopped}" if stopped else "COMPLETED all levels without instability") + f" | report: {path}", flush=True)
    return 1 if stopped else 0

if __name__ == "__main__":
    sys.exit(main())
