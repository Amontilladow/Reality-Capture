"""Idempotent provisioning through Superset's own REST API (admin password never leaves the container).
Creates: the BI database connection (bi_reader, tenant option, pool limits), five datasets with saved KPI metrics,
charts and four dashboards. Prints SUPERSET_KPI lines for reconciliation. No secrets are printed."""
import json, os, sys, time
import requests
from urllib.parse import quote

class InternalSession(requests.Session):
    """Internal calls use plain http on 127.0.0.1, but the session cookie is Secure (right for the public https address).
    Before each request, the cookies are marked sendable on this internal connection. Nothing changes for browsers."""
    def request(self, *a, **k):
        for ck in self.cookies: ck.secure = False
        return super().request(*a, **k)

BASE = f"http://127.0.0.1:{os.environ.get('PORT', '8088')}"
S = InternalSession()

DB_NAME = "M4OS BI (staging)"

def wait():
    for _ in range(90):
        try:
            if S.get(f"{BASE}/health", timeout=3).status_code == 200: return
        except Exception: pass
        time.sleep(2)
    sys.exit("Superset did not become healthy")

def login():
    r = S.post(f"{BASE}/api/v1/security/login", json={"username": os.environ.get("SUPERSET_ADMIN_USER", "m4os_bi_admin"),
        "password": os.environ["SUPERSET_ADMIN_PASSWORD"], "provider": "db", "refresh": True}, timeout=20)
    r.raise_for_status()
    S.headers["Authorization"] = "Bearer " + r.json()["access_token"]
    c = S.get(f"{BASE}/api/v1/security/csrf_token/", timeout=20); c.raise_for_status()
    S.headers.update({"X-CSRFToken": c.json()["result"], "Referer": BASE})

def api(method, path, **kw):
    r = S.request(method, f"{BASE}/api/v1/{path}", timeout=60, **kw)
    if r.status_code >= 300:
        raise RuntimeError(f"{method} {path} -> {r.status_code} {r.text[:300]}")
    return r.json()

def find(kind, col, value):
    q = quote(f"(filters:!((col:{col},opr:eq,value:'{value}')),page_size:100)")
    res = api("GET", f"{kind}/?q={q}")["result"]
    return res[0]["id"] if res else None

# ── database ─────────────────────────────────────────────────────────────────────────────────────────────────
def ensure_database():
    from sqlalchemy.engine import URL
    url = URL.create("postgresql+psycopg2", username="bi_reader", password=os.environ.get("M4OS_BI_READER_PASSWORD") or os.environ["BI_READER_PASSWORD"],
        host=os.environ["BI_DB_HOST"], port=int(os.environ.get("BI_DB_PORT", "5432")), database=os.environ["BI_DB_NAME"], query={"sslmode": os.environ.get("BI_DB_SSLMODE", "require")})
    opts = f"-c app.current_company_id={os.environ['BI_TENANT_ID']} -c statement_timeout=15000 -c default_transaction_read_only=on"
    extra = {"engine_params": {"connect_args": {"options": opts}, "pool_pre_ping": True},
             "allows_virtual_table_explore": False}
    body = {"database_name": DB_NAME, "sqlalchemy_uri": url.render_as_string(hide_password=False), "extra": json.dumps(extra),
            "expose_in_sqllab": os.environ.get("BI_SQLLAB_ENABLED", "false") == "true",
            "allow_dml": False, "allow_file_upload": False, "allow_ctas": False, "allow_cvas": False, "allow_run_async": False, "cache_timeout": int(os.environ.get("CACHE_SECONDS", "300"))}
    did = find("database", "database_name", DB_NAME)
    if did: api("PUT", f"database/{did}", json=body)
    else: did = api("POST", "database/", json=body)["id"]
    print(f"database id={did} sqllab={body['expose_in_sqllab']} dml=False upload=False")
    return did

# ── datasets and saved metrics ───────────────────────────────────────────────────────────────────────────────
F = lambda cond: f"COUNT(*) FILTER (WHERE {cond})"
CUR = "is_current"
DATASETS = {
 "drawing_register_status": {
   "all_drawings": "COUNT(*)",
   "current_drawings": F(CUR),
   "consultant_approved": F(f"{CUR} AND consultant_approved"),
   "m4_released": F(f"{CUR} AND engineering_release = 'RELEASED'"),
   "approved_awaiting_release": F(f"{CUR} AND consultant_approved AND engineering_release <> 'RELEASED'"),
   "rejected_or_resubmit": F(f"{CUR} AND consultant_group IN ('REJECTED','REVISE_RESUBMIT')"),
   "under_consultant_review": F(f"{CUR} AND consultant_group = 'UNDER_REVIEW'"),
   "unknown_status": F(f"{CUR} AND consultant_group = 'UNKNOWN'"),
   "superseded_or_withdrawn": F("NOT is_current")},
 "open_rfis_issues": {
   "open_items": "COUNT(*)",
   "open_rfis": F("item_type = 'RFI'"), "overdue_rfis": F("item_type = 'RFI' AND is_overdue"),
   "open_issues": F("item_type = 'ISSUE'"), "overdue_issues": F("item_type = 'ISSUE' AND is_overdue"),
   "critical_issues": F("item_type = 'ISSUE' AND priority = 'critical'"),
   "critical_or_high_items": F("is_critical_or_high"), "overdue_items": F("is_overdue"), "unassigned_items": F("NOT is_assigned")},
 "import_activity": {
   "import_batches": "COUNT(*)", "files_processed": "COALESCE(SUM(file_count),0)",
   "imports_success": F("outcome_group = 'SUCCESS'"), "imports_partial": F("outcome_group = 'PARTIAL'"),
   "imports_failed": F("outcome_group = 'FAILED'"), "imports_in_progress": F("outcome_group = 'IN_PROGRESS'"),
   "success_rate_pct": "ROUND(100.0 * COUNT(*) FILTER (WHERE outcome_group = 'SUCCESS') / NULLIF(COUNT(*) FILTER (WHERE outcome_group <> 'IN_PROGRESS'), 0), 1)",
   "failure_rate_pct": "ROUND(100.0 * COUNT(*) FILTER (WHERE outcome_group = 'FAILED') / NULLIF(COUNT(*) FILTER (WHERE outcome_group <> 'IN_PROGRESS'), 0), 1)",
   "avg_processing_seconds": "ROUND(AVG(processing_seconds)::numeric, 1)"},
 "projects": {"active_projects": F("is_active"), "all_projects": "COUNT(*)"},
 "data_freshness": {"rows": "COUNT(*)"},
}
DS = {}

def ensure_datasets(dbid):
    for name, metrics in DATASETS.items():
        did = None
        q = quote(f"(filters:!((col:table_name,opr:eq,value:'{name}')),page_size:50)")
        for r in api("GET", f"dataset/?q={q}")["result"]:
            if r["schema"] == "bi": did = r["id"]
        if not did: did = api("POST", "dataset/", json={"database": dbid, "schema": "bi", "table_name": name})["id"]
        have = {m["metric_name"]: m["id"] for m in api("GET", f"dataset/{did}")["result"]["metrics"]}  # re-runs update metrics in place
        ml = []
        for k, v in metrics.items():
            m = {"metric_name": k, "expression": v, "verbose_name": k.replace("_", " ").capitalize()}
            if k in have: m["id"] = have[k]
            ml.append(m)
        api("PUT", f"dataset/{did}?override_columns=true", json={"cache_timeout": int(os.environ.get("CACHE_SECONDS", "300")), "metrics": ml})
        DS[name] = did
    print("datasets", DS)

# ── charts ───────────────────────────────────────────────────────────────────────────────────────────────────
CHARTS = {}
def flt(col, op, val): return {"expressionType": "SIMPLE", "subject": col, "operator": op, "comparator": val, "clause": "WHERE"}

def build(title, ds, viz, metrics, groupby=None, x=None, filters=None, extra=None, limit=1000, grain=None):
    groupby = groupby or []; filters = filters or []
    params = {"viz_type": viz, "datasource": f"{DS[ds]}__table", "adhoc_filters": filters, "row_limit": limit, "time_range": "No filter"}
    cols = list(groupby)
    if viz == "big_number_total":
        params.update({"metric": metrics[0], "subheader": "", "header_font_size": 0.5, "subtitle_font_size": 0.15, "y_axis_format": "SMART_NUMBER"})
    elif viz == "pie":
        params.update({"metric": metrics[0], "groupby": groupby, "show_labels": True, "label_type": "key_value_percent", "donut": True, "show_legend": True, "legendType": "scroll"})
    elif viz == "table":
        params.update({"query_mode": "aggregate", "groupby": groupby, "metrics": metrics, "all_columns": [], "percent_metrics": [], "order_desc": True, "include_time": False})
    elif viz == "table_raw":
        params.update({"viz_type": "table", "query_mode": "raw", "all_columns": groupby, "metrics": [], "groupby": [], "order_desc": False})
    else:  # echarts_timeseries_bar
        params.update({"x_axis": x, "metrics": metrics, "groupby": groupby, "stack": "Stack" if len(metrics) > 1 or groupby else None, "orientation": "vertical",
                       "show_legend": True, "legendType": "scroll", "legendOrientation": "top", "x_axis_sort_asc": True, "truncate_metric": True})
        if grain: params["time_grain_sqla"] = grain
        cols = ([x] if x else []) + groupby
    if extra: params.update(extra)
    q = {"filters": [{"col": f["subject"], "op": f["operator"], "val": f["comparator"]} for f in filters], "row_limit": limit,
         "metrics": metrics, "columns": cols if viz != "big_number_total" else [], "orderby": [[metrics[0], False]] if metrics and viz != "table_raw" else [], "extras": {}}
    if grain and x: q["extras"]["time_grain_sqla"] = grain
    qc = {"datasource": {"id": DS[ds], "type": "table"}, "force": False, "queries": [q], "form_data": params, "result_format": "json", "result_type": "full"}
    return {"slice_name": title, "viz_type": "table" if viz == "table_raw" else viz, "datasource_id": DS[ds], "datasource_type": "table",
            "params": json.dumps(params), "query_context": json.dumps(qc), "_ds": ds, "_q": qc}

def chart(title, *a, **k):
    CHARTS[title] = build(title, *a, **k); return title

def ensure_charts():
    for title, c in CHARTS.items():
        body = {k: v for k, v in c.items() if not k.startswith("_")}
        cid = find("chart", "slice_name", title)
        if cid: api("PUT", f"chart/{cid}", json=body)
        else: cid = api("POST", "chart/", json=body)["id"]
        c["id"] = cid

def defs():
    DR, OI, IA, PR, FR = "drawing_register_status", "open_rfis_issues", "import_activity", "projects", "data_freshness"
    tile = lambda t, ds, m: chart(t, ds, "big_number_total", [m])
    asof = lambda dash: chart(f"{dash} | Data as of (query time)", FR, "table_raw", [], groupby=["query_executed_at", "latest_drawing_change", "latest_rfi_change", "latest_issue_change", "latest_import_batch"], limit=1)
    D = {}
    # Dashboard 01 ───────────────────────────────────────────────
    D["01 Executive Engineering Overview"] = [
      [tile("Active projects", PR, "active_projects"), tile("Current drawings", DR, "current_drawings"), tile("Consultant approved", DR, "consultant_approved"),
       tile("Approved, awaiting M4 release", DR, "approved_awaiting_release"), tile("M4 released", DR, "m4_released")],
      [tile("Open RFIs", OI, "open_rfis"), tile("Overdue RFIs", OI, "overdue_rfis"), tile("Open issues", OI, "open_issues"),
       tile("Overdue issues", OI, "overdue_issues"), tile("Critical issues", OI, "critical_issues")],
      [chart("Drawing pipeline by project", DR, "echarts_timeseries_bar", ["m4_released", "approved_awaiting_release", "rejected_or_resubmit", "under_consultant_review", "unknown_status"], x="project_name"),
       chart("Engineering backlog by project", OI, "echarts_timeseries_bar", ["open_rfis", "open_issues", "overdue_items"], x="project_name")],
      [chart("Project performance (drawings)", DR, "table", ["current_drawings", "consultant_approved", "approved_awaiting_release", "m4_released", "rejected_or_resubmit"], groupby=["project_name"]),
       chart("Project performance (RFIs and issues)", OI, "table", ["open_rfis", "overdue_rfis", "open_issues", "overdue_issues", "critical_issues"], groupby=["project_name"])],
      [asof("01")]]
    # Dashboard 02 ───────────────────────────────────────────────
    D["02 Drawing Register Analytics"] = [
      [tile("All register drawings", DR, "all_drawings"), tile("Current drawings", DR, "current_drawings"), tile("Approved, awaiting M4 release", DR, "approved_awaiting_release"),
       tile("Superseded or withdrawn", DR, "superseded_or_withdrawn")],
      [chart("Drawings by project", DR, "echarts_timeseries_bar", ["current_drawings"], x="project_name"),
       chart("Drawings by discipline", DR, "pie", ["current_drawings"], groupby=["discipline"])],
      [chart("Consultant approval status", DR, "pie", ["current_drawings"], groupby=["consultant_group"]),
       chart("M4 release status", DR, "pie", ["current_drawings"], groupby=["engineering_release"])],
      [chart("Approved but not released, by project and discipline", DR, "table", ["approved_awaiting_release"], groupby=["project_name", "discipline"]),
       chart("Rejected or resubmit by register update month", DR, "echarts_timeseries_bar", ["rejected_or_resubmit"], x="register_updated_at", grain="P1M")],
      [chart("Superseded and withdrawn by project", DR, "echarts_timeseries_bar", ["superseded_or_withdrawn"], x="project_name"), asof("02")]]
    # Dashboard 03 ───────────────────────────────────────────────
    D["03 RFI and Issues Management"] = [
      [tile("Open RFIs", OI, "open_rfis"), tile("Open issues", OI, "open_issues"), tile("Overdue items", OI, "overdue_items"), tile("Critical or high items", OI, "critical_or_high_items")],
      [chart("Open items by type and priority", OI, "echarts_timeseries_bar", ["open_items"], x="priority", groupby=["item_type"]),
       chart("Ageing distribution", OI, "echarts_timeseries_bar", ["open_items"], x="ageing_bucket", groupby=["item_type"])],
      [chart("Project-level responsibility", OI, "table", ["open_rfis", "open_issues", "overdue_items", "critical_or_high_items", "unassigned_items"], groupby=["project_name"]),
       chart("Responsible company (issues)", OI, "pie", ["open_issues"], groupby=["responsible_company"], filters=[flt("item_type", "==", "ISSUE")])],
      [asof("03")]]
    # Dashboard 04 ───────────────────────────────────────────────
    D["04 Document Import and System Activity"] = [
      [tile("Import batches", IA, "import_batches"), tile("Files processed", IA, "files_processed"), tile("Successful", IA, "imports_success"),
       tile("Partial", IA, "imports_partial"), tile("Failed", IA, "imports_failed")],
      [tile("Success rate % (finished batches)", IA, "success_rate_pct"), tile("Failure rate % (finished batches)", IA, "failure_rate_pct"), tile("Average processing seconds", IA, "avg_processing_seconds")],
      [chart("Daily import activity by outcome", IA, "echarts_timeseries_bar", ["import_batches"], x="created_date", groupby=["outcome_group"], grain="P1D"),
       chart("Imports by project and outcome", IA, "echarts_timeseries_bar", ["import_batches"], x="project_name", groupby=["outcome_group"])],
      [chart("Processing duration by project", IA, "table", ["import_batches", "avg_processing_seconds", "files_processed"], groupby=["project_name"]), asof("04")]]
    return D

NOTE = ("**Reading this dashboard.** Consultant approval and M4 engineering release are separate measures: a drawing counts as M4 released only "
        "when an active engineering release record exists. 'Data as of' shows when the query behind the numbers ran; results are cached for "
        f"{int(os.environ.get('CACHE_SECONDS', '300')) // 60} minutes, so that time can be older than the moment you open the page. Staging data is synthetic.")

def layout(rows, title):
    pos = {"DASHBOARD_VERSION_KEY": "v2", "ROOT_ID": {"type": "ROOT", "id": "ROOT_ID", "children": ["GRID_ID"]},
           "GRID_ID": {"type": "GRID", "id": "GRID_ID", "children": [], "parents": ["ROOT_ID"]},
           "HEADER_ID": {"id": "HEADER_ID", "type": "HEADER", "meta": {"text": title}}}
    rid = 0
    def row(children_specs):
        nonlocal rid; rid += 1; r = f"ROW-{rid}"
        pos[r] = {"type": "ROW", "id": r, "children": [], "parents": ["ROOT_ID", "GRID_ID"], "meta": {"background": "BACKGROUND_TRANSPARENT"}}
        pos["GRID_ID"]["children"].append(r)
        for i, (kind, meta) in enumerate(children_specs):
            cid = f"{kind}-{rid}-{i}"
            pos[cid] = {"type": kind, "id": cid, "children": [], "parents": ["ROOT_ID", "GRID_ID", r], "meta": meta}
            pos[r]["children"].append(cid)
    row([("MARKDOWN", {"width": 12, "height": 12, "code": NOTE})])
    for specs in rows:
        n = len(specs); w = max(2, 12 // n); kinds = {CHARTS[t]["viz_type"] for t in specs}; h = 16 if kinds == {"big_number_total"} else 40
        row([("CHART", {"width": w, "height": h, "chartId": CHARTS[t]["id"], "sliceName": t}) for t in specs])
    return pos

def ensure_dashboards(D):
    links = {}  # chart title -> every dashboard that uses it (a chart shared by two dashboards must be linked to both)
    for title, rows in D.items():
        pos = layout(rows, title)
        body = {"dashboard_title": title, "slug": "m4os-" + title.split()[0], "published": True, "position_json": json.dumps(pos),
                "json_metadata": json.dumps({"refresh_frequency": 0, "color_scheme": "supersetColors", "positions": pos})}
        did = find("dashboard", "dashboard_title", title)
        if did: api("PUT", f"dashboard/{did}", json=body)
        else: did = api("POST", "dashboard/", json=body)["id"]
        for r in rows:
            for t in r: links.setdefault(t, []).append(did)
        print(f"dashboard '{title}' id={did} charts={sum(len(r) for r in rows)}")
    for t, dids in links.items():
        api("PUT", f"chart/{CHARTS[t]['id']}", json={"dashboards": sorted(set(dids))})

def kpi_lines():
    """Runs every KPI tile through Superset's own chart-data endpoint and prints the value, for reconciliation."""
    for t, c in CHARTS.items():
        if c["viz_type"] != "big_number_total": continue
        r = api("POST", "chart/data", json=c["_q"])
        row = r["result"][0]["data"][0]
        print("SUPERSET_KPI|" + t + "|" + json.dumps(list(row.values())[0]))
    for t in ("Drawing pipeline by project", "Engineering backlog by project", "Project performance (drawings)", "Project performance (RFIs and issues)",
              "Open items by type and priority", "Ageing distribution", "Imports by project and outcome", "Consultant approval status", "M4 release status", "Drawings by discipline", "Responsible company (issues)", "Drawings by project"):
        r = api("POST", "chart/data", json=CHARTS[t]["_q"])
        print("SUPERSET_GROUP|" + t + "|" + json.dumps(r["result"][0]["data"], default=str, sort_keys=True))

if __name__ == "__main__":
    wait(); login()
    dbid = ensure_database(); ensure_datasets(dbid)
    D = defs(); ensure_charts(); ensure_dashboards(D); kpi_lines()
    print("PROVISION COMPLETE charts=%d dashboards=%d" % (len(CHARTS), len(D)))
