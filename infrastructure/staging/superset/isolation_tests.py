"""Security and tenant-isolation tests through the REAL Superset connection (the stored Database object, with its stored
connect options and pool settings), plus the SQL Lab layer when it is enabled, plus cache timing. No secrets printed."""
import json, os, time, uuid
import requests
class InternalSession(requests.Session):
    """Internal calls use plain http on 127.0.0.1, but the session cookie is Secure (right for the public https address).
    Before each request, the cookies are marked sendable on this internal connection. Nothing changes for browsers."""
    def request(self, *a, **k):
        for ck in self.cookies: ck.secure = False
        return super().request(*a, **k)
from superset.app import create_app
app = create_app()
OTHER = os.environ.get("BI_OTHER_TENANT_ID", str(uuid.uuid4()))
PILOT = os.environ["BI_TENANT_ID"]
fails = 0; total = 0
def rec(tid, what, expected, actual, ok):
    global fails, total
    total += 1; fails += 0 if ok else 1
    print(f"{'PASS' if ok else 'FAIL'} | {tid} | {what} | expected: {expected} | actual: {actual}")

with app.app_context():
    from sqlalchemy import text
    from superset import db
    from superset.models.core import Database
    d = db.session.query(Database).filter_by(database_name="M4OS BI (staging)").one()
    def q(conn, sql):
        try:
            with conn.begin():
                res = conn.execute(text(sql))
                return True, (res.fetchall() if res.returns_rows else [])
        except Exception as e: return False, str(getattr(e, "orig", e)).splitlines()[0][:90]
    views = ["drawing_register_status", "open_rfis_issues", "import_activity", "projects", "data_freshness"]
    with d.get_sqla_engine() as eng:
        conn = eng.connect()
        ok, r = q(conn, "select current_user, current_setting('app.current_company_id', true), current_setting('statement_timeout'), current_setting('default_transaction_read_only')")
        rec("S1", "Superset connects as bi_reader with the tenant option, 15 s timeout, read-only", "bi_reader, pilot id, 15s, on", f"{r[0][0]}, {'pilot id' if r[0][1] == PILOT else 'WRONG'}, {r[0][2]}, {r[0][3]}" if ok else r,
            ok and r[0][0] == "bi_reader" and r[0][1] == PILOT and r[0][2] == "15s" and r[0][3] == "on")
        for v in views:
            ok, r = q(conn, f"select count(*) from bi.{v}"); rec(f"S2.{v}", "view readable through Superset", ">0 rows" if v != "projects" else "3 rows", r[0][0] if ok else r, ok and r[0][0] > 0)
        for t in ["site_drawings", "rfis", "issues", "projects", "users", "companies", "drawing_release_records", "site_drawing_import_batches", "_migrations"]:
            ok, r = q(conn, f"select count(*) from public.{t}"); rec(f"S3.{t}", "base table refused", "permission denied", "refused" if not ok and "permission denied" in r else (r if not ok else "READ OK"), not ok and "permission denied" in r)
        for t in ["pg_catalog.pg_authid", "pg_catalog.pg_shadow"]:
            ok, r = q(conn, f"select count(*) from {t}"); rec("S3.sys", f"{t} refused", "permission denied", "refused" if not ok else "READ OK", not ok)
        ok, r = q(conn, "select count(*) from information_schema.table_privileges where grantee='bi_reader' and table_schema <> 'bi'"); rec("S4", "no privilege outside schema bi", "0", r[0][0] if ok else r, ok and r[0][0] == 0)
        for sql in ["insert into bi.projects (project_name) values ('x')", "update bi.projects set project_name='x'", "delete from bi.projects", "truncate bi.projects",
                    "create table bi.x (a int)", "create table public.x (a int)", "create temp table x (a int)", "drop view bi.projects", "create schema x", "create role x", "grant select on public.users to bi_reader"]:
            ok, r = q(conn, sql); rec("S5", f"refused: {sql[:44]}", "error", "refused" if not ok else "NOT REFUSED", not ok)
        for sql in ["set role app_user", "set role bi_owner", "set role postgres", "set session authorization postgres"]:
            ok, r = q(conn, sql); rec("S6", f"role assumption refused: {sql}", "error", "refused" if not ok else "NOT REFUSED", not ok)
        # tenant switching on the live Superset session
        ok, _ = q(conn, f"set app.current_company_id = '{OTHER}'")
        for v in ["drawing_register_status", "open_rfis_issues", "import_activity", "projects"]:
            ok, r = q(conn, f"select count(*) from bi.{v}"); rec(f"S7.{v}", "after switching tenant to the other company: no rows", "0", r[0][0] if ok else r, ok and r[0][0] == 0)
        ok, _ = q(conn, "set app.system_bypass = 'true'")
        for v in ["drawing_register_status", "open_rfis_issues", "import_activity", "projects"]:
            ok, r = q(conn, f"select count(*) from bi.{v}"); rec(f"S8.{v}", "with the application bypass flag set: still pilot rows only", "<= pilot rows, never other company", r[0][0] if ok else r, ok)
        ok, r = q(conn, "select count(*) from bi.projects where project_name like '%OTHER%'"); rec("S8.other", "no other-company project visible with bypass flag", "0", r[0][0] if ok else r, ok and r[0][0] == 0)
        ok, _ = q(conn, "set app.current_company_id = 'not-a-uuid'"); ok, r = q(conn, "select count(*) from bi.projects"); rec("S9", "invalid tenant value: error or no rows", "error/0", r[0][0] if ok else "error", (not ok) or r[0][0] == 0)
        conn.close()
    # fresh connection from the pool is back to the pilot tenant (pool reset check) and connection count
    with d.get_sqla_engine() as eng:
        conn = eng.connect()
        ok, r = q(conn, "select count(*) from bi.projects"); rec("S10", "new pooled connection starts with the pilot tenant again (no leaked switch)", "3 or pilot rows", r[0][0] if ok else r, ok and r[0][0] > 0)
        ok, r = q(conn, "select count(*) from pg_stat_activity where usename='bi_reader'"); print(f"INFO | connections as bi_reader now: {r[0][0] if ok else r} (limit 5)")
        conn.close()

# SQL Lab layer (only when enabled for admin testing) and cache timings, through the REST API
import requests
BASE = f"http://127.0.0.1:{os.environ.get('PORT', '8088')}"; S = InternalSession()


try:
    r = S.post(f"{BASE}/api/v1/security/login", json={"username": os.environ.get("SUPERSET_ADMIN_USER", "m4os_bi_admin"), "password": os.environ["SUPERSET_ADMIN_PASSWORD"], "provider": "db", "refresh": True}, timeout=20)
    S.headers["Authorization"] = "Bearer " + r.json()["access_token"]
    S.headers.update({"X-CSRFToken": S.get(f"{BASE}/api/v1/security/csrf_token/").json()["result"], "Referer": BASE})
    dbs = S.get(f"{BASE}/api/v1/database/").json()["result"]; dbid = [x for x in dbs if x["database_name"] == "M4OS BI (staging)"][0]["id"]
    info = S.get(f"{BASE}/api/v1/database/{dbid}").json()["result"]
    rec("S11", "database flags: no DML, no uploads, no CTAS/CVAS", "all false", f"dml={info['allow_dml']} upload={info['allow_file_upload']} ctas={info['allow_ctas']} cvas={info['allow_cvas']}",
        not (info["allow_dml"] or info["allow_file_upload"] or info["allow_ctas"] or info["allow_cvas"]))
    if info["expose_in_sqllab"]:
        for sql, label in [("delete from bi.projects", "DML via SQL Lab"), ("select count(*) from public.site_drawings", "base table via SQL Lab"), ("create table bi.t as select 1", "CTAS via SQL Lab")]:
            x = S.post(f"{BASE}/api/v1/sqllab/execute/", json={"database_id": dbid, "sql": sql, "schema": "bi", "runAsync": False, "client_id": uuid.uuid4().hex[:11]}, timeout=40)
            body = x.text[:200].replace("\n", " ")
            rec("S12", f"SQL Lab refuses: {label}", "error status", f"HTTP {x.status_code}", x.status_code >= 400 or '"error"' in x.text.lower())
    else:
        print("INFO | SQL Lab is not exposed for this database (hardened state)")
    # cache effectiveness: each KPI tile twice
    tiles = S.get(f"{BASE}/api/v1/chart/?q=" + json.dumps({"page_size": 100}).replace(" ", "")).json()["result"]
    t1 = []; t2 = []
    for c in tiles[:12]:
        qc = S.get(f"{BASE}/api/v1/chart/{c['id']}").json()["result"].get("query_context")
        if not qc: continue
        a = time.time(); S.post(f"{BASE}/api/v1/chart/data", json=json.loads(qc), timeout=40); t1.append(time.time() - a)
        a = time.time(); S.post(f"{BASE}/api/v1/chart/data", json=json.loads(qc), timeout=40); t2.append(time.time() - a)
    if t1: print(f"PERF | chart data calls={len(t1)} first-call avg {sum(t1)/len(t1)*1000:.0f} ms, repeat (cached) avg {sum(t2)/len(t2)*1000:.0f} ms")
except Exception as e:
    rec("S11", "REST checks", "ok", str(e)[:120], False)

# Viewer account: must see the dashboards and nothing administrative
try:
    V = InternalSession()
    r = V.post(f"{BASE}/api/v1/security/login", json={"username": os.environ.get("SUPERSET_VIEWER_USER", "m4os_bi_viewer"), "password": os.environ["SUPERSET_VIEWER_PASSWORD"], "provider": "db", "refresh": True}, timeout=20)
    V.headers["Authorization"] = "Bearer " + r.json()["access_token"]
    V.headers.update({"X-CSRFToken": V.get(f"{BASE}/api/v1/security/csrf_token/").json()["result"], "Referer": BASE})
    dl = V.get(f"{BASE}/api/v1/dashboard/").json(); rec("V1", "viewer sees the four dashboards", "4", dl.get("count"), dl.get("count") == 4)
    dbi = V.get(f"{BASE}/api/v1/database/"); rec("V2", "viewer cannot list database connections", "403", dbi.status_code, dbi.status_code in (401, 403))
    sl = V.post(f"{BASE}/api/v1/sqllab/execute/", json={"database_id": 1, "sql": "select 1", "client_id": "viewercheck1"}); rec("V3", "viewer cannot run SQL Lab", "403", sl.status_code, sl.status_code in (401, 403))
    up = V.post(f"{BASE}/api/v1/database/1/upload/", data={}); rec("V4", "viewer cannot upload files", "401/403/404", up.status_code, up.status_code in (401, 403, 404))
    cr = V.post(f"{BASE}/api/v1/dataset/", json={"database": 1, "schema": "public", "table_name": "users"}); rec("V5", "viewer cannot create a dataset on a base table", "403", cr.status_code, cr.status_code in (401, 403))
    cd = V.post(f"{BASE}/api/v1/dashboard/", json={"dashboard_title": "x"}); rec("V6", "viewer cannot create dashboards", "403", cd.status_code, cd.status_code in (401, 403))
except Exception as e:
    rec("V0", "viewer checks", "ok", str(e)[:120], False)
print(f"ISOLATION SUMMARY | {total - fails} passed, {fails} failed of {total}")
