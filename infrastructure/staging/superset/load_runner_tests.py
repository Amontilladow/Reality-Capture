"""Local functional tests for load_runner.py against a mock Superset (no real service is contacted). Run: python load_runner_tests.py"""
import json, os, subprocess, sys, tempfile, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
HERE = os.path.dirname(os.path.abspath(__file__)); STATE = {}

class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def handle(self):
        try: super().handle()
        except (BrokenPipeError, ConnectionResetError): pass
    def send(self, code, obj):
        b = json.dumps(obj).encode(); self.send_response(code); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def sick(self): return STATE.get("sick_after") is not None and time.time() > STATE["sick_after"]
    def do_GET(self):
        if self.path == "/health":
            if STATE.get("health_down") or self.sick(): time.sleep(7)
            return self.send(200, {"ok": 1})
        if self.path.startswith("/api/v1/security/csrf_token"): return self.send(200, {"result": "t"})
        if self.path.startswith("/api/v1/dashboard/1/charts"): return self.send(200, {"result": [{"id": 1}, {"id": 2}]})
        if self.path.startswith("/api/v1/dashboard/"): return self.send(200, {"result": [{"id": 1, "dashboard_title": "D1"}]})
        if self.path.startswith("/api/v1/chart/"): return self.send(200, {"result": {"query_context": json.dumps({"datasource": {"id": 1}})}})
        self.send(404, {})
    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0); self.rfile.read(n)
        if self.path == "/api/v1/security/login": return self.send(200, {"access_token": "x"})
        if self.path == "/api/v1/chart/data":
            time.sleep(7 if self.sick() else STATE.get("lat", 0.02))
            return self.send(500 if STATE.get("fail") else 200, {"result": []})
        self.send(404, {})

def run(env, timeout=120, watch=None):
    e = dict(os.environ, LOAD_THINK_SCALE="0.01", LOAD_THINK_MIN_S="10", LOAD_THINK_MAX_S="10", LOAD_DURATION_S="3", LOAD_HEALTH_INTERVAL_S="1",
             LOAD_HEALTH_TIMEOUT_S="2", LOAD_PREFLIGHT_PROBES="2", LOAD_REQUEST_TIMEOUT_S="10", SUPERSET_VIEWER_PASSWORD="not-a-real-password")
    e.update(env); p = subprocess.Popen([sys.executable, os.path.join(HERE, "load_runner.py")], env=e, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, cwd=HERE)
    seen = []
    if watch:
        while p.poll() is None:
            if os.path.exists(watch): seen.append(sum(1 for _ in open(watch)))
            time.sleep(0.5)
    out = p.communicate(timeout=timeout)[0]; return p.returncode, out, seen

def rows(path): return [json.loads(l) for l in open(path)] if os.path.exists(path) else []
RES = []
def check(name, cond, info=""):
    RES.append(cond); print(("PASS" if cond else "FAIL"), "|", name, info)

if __name__ == "__main__":
    srv = ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_address[1]}"; d = tempfile.mkdtemp()
    # T1 healthy: every level/scenario appended and flushed while the run is still going; ascending levels; separate scenarios
    STATE.clear(); rp = os.path.join(d, "t1.jsonl")
    rc, out, seen = run(dict(LOAD_BASE_URL=url, LOAD_REPORT_PATH=rp, LOAD_LEVELS="2,4", LOAD_SCENARIOS="cold,warm,refresh"), watch=rp)
    r = rows(rp)
    check("T1 completes, exit 0", rc == 0 and "COMPLETED" in out, f"rc={rc}")
    check("T1 one flushed line per level/scenario (6)", len(r) == 6, f"lines={len(r)}")
    check("T1 results visible before the process ended", len(seen) > 0 and min(seen) < 6 and max(seen) >= 1, f"line counts seen while running={sorted(set(seen))}")
    check("T1 order is level-major, ascending", [(x["users"], x["scenario"]) for x in r] == [(2, "cold"), (2, "warm"), (2, "refresh"), (4, "cold"), (4, "warm"), (4, "refresh")])
    f = r[0]
    check("T1 fields present", all(k in f for k in ("dashboard_p50_s", "dashboard_p95_s", "dashboard_max_s", "chart_ok", "chart_failed", "http_codes", "peak_concurrent_requests", "duration_s", "started_at", "ended_at", "health", "cache")), "")
    check("T1 only 200s, concurrency recorded", f["http_codes"] == {"200": f["chart_requests"]} and f["peak_concurrent_requests"] >= 1, f"codes={f['http_codes']} peak={f['peak_concurrent_requests']}")
    check("T1 no password or token in output", "not-a-real-password" not in out and "access_token" not in out)
    # T2 service becomes unhealthy mid-run: guard aborts quickly, later levels never start
    STATE.clear(); STATE["sick_after"] = time.time() + 6; rp = os.path.join(d, "t2.jsonl"); t0 = time.time()
    rc, out, _ = run(dict(LOAD_BASE_URL=url, LOAD_REPORT_PATH=rp, LOAD_LEVELS="2,4,8", LOAD_SCENARIOS="cold,warm", LOAD_DURATION_S="8"))
    r = rows(rp)
    check("T2 stops automatically, exit 1", rc == 1 and "STOPPED at first instability" in out, f"rc={rc} after {time.time()-t0:.0f}s")
    check("T2 health guard named as the reason", any("health guard" in w for x in r for w in x["instability"]), "")
    check("T2 no level after the unstable one started", len(r) <= 2 and r[-1]["users"] == 2, f"rows={[(x['users'], x['scenario']) for x in r]}")
    # T3 error threshold stops at the first run
    STATE.clear(); STATE["fail"] = True; rp = os.path.join(d, "t3.jsonl")
    rc, out, _ = run(dict(LOAD_BASE_URL=url, LOAD_REPORT_PATH=rp, LOAD_LEVELS="2,4", LOAD_SCENARIOS="cold,warm"))
    r = rows(rp)
    check("T3 error rate stops the test at the first run", rc == 1 and len(r) == 1 and r[0]["http_codes"].get("500", 0) > 0 and r[0]["chart_failed"] > 0, f"rows={len(r)} codes={r[0]['http_codes'] if r else None}")
    # T4 pre-flight failure generates nothing
    STATE.clear(); STATE["health_down"] = True; rp = os.path.join(d, "t4.jsonl")
    rc, out, _ = run(dict(LOAD_BASE_URL=url, LOAD_REPORT_PATH=rp, LOAD_LEVELS="2"))
    check("T4 pre-flight failure: nothing generated", rc != 0 and "pre-flight failed" in out and not rows(rp))
    # T5 guards: URL required; levels ascending; in-process vu refused; legacy path still importable and untouched
    STATE.clear(); env = dict(os.environ); env.pop("LOAD_BASE_URL", None)
    p = subprocess.run([sys.executable, os.path.join(HERE, "load_runner.py")], env=env, capture_output=True, text=True, cwd=HERE)
    check("T5a runner refuses to start without LOAD_BASE_URL", p.returncode != 0 and "LOAD_BASE_URL is required" in (p.stdout + p.stderr))
    rc, out, _ = run(dict(LOAD_BASE_URL=url, LOAD_LEVELS="8,4", LOAD_REPORT_PATH=os.path.join(d, "t5.jsonl")))
    check("T5b descending levels refused", rc != 0 and "ascending" in out)
    p = subprocess.run([sys.executable, os.path.join(HERE, "load_test.py")], env=dict(os.environ, LOAD_PROFILE="vu"), capture_output=True, text=True, cwd=HERE)
    check("T5c in-container vu profile refused", p.returncode != 0 and "must not run inside the Superset container" in (p.stdout + p.stderr))
    src = open(os.path.join(HERE, "load_test.py")).read()
    check("T5d legacy default profile and function untouched", 'os.environ.get("LOAD_PROFILE", "legacy")' in src and "def legacy(S):" in src)
    print(f"\nLOAD RUNNER TESTS: {sum(RES)} of {len(RES)} passed"); sys.exit(0 if all(RES) else 1)
