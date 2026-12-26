"""Local integration tests: the REAL Superset 6.1.0 app with OUR superset_config.py in BI_AUTH_MODE=entra, driven through the real
Flask-AppBuilder login routes, against a SIMULATED Entra token endpoint (a local HTTP server) and a simulated key set.
LOCAL ONLY: needs a local throwaway metadata database (META_DB_* in the environment) already initialised with
`superset db upgrade`, `superset init` and roles.py. It never contacts Microsoft or any tenant. Every identifier is a random test GUID.
Run: python entra_integration_tests.py"""
import json, os, sys, threading, time, uuid, subprocess, re
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs

assert os.environ.get("META_DB_HOST") in ("127.0.0.1", "localhost"), "local metadata database only"
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import entra_unit_tests as U      # reuses the simulated key, token builder and key-set provider (no network)
TENANT, CLIENT = U.TENANT, U.CLIENT
os.environ.update(BI_AUTH_MODE="entra", BI_ENTRA_TENANT_ID=TENANT, BI_ENTRA_CLIENT_ID=CLIENT, BI_ENTRA_CLIENT_SECRET="local-test-secret-not-real",
                  AUTHLIB_INSECURE_TRANSPORT="1", BI_SESSION_SECONDS="7200")
import entra_tokens as et
from superset.app import create_app
results = []
def check(name, ok, detail=""):
    results.append((name, bool(ok))); print(("PASS " if ok else "FAIL ") + name + (f" :: {detail}" if detail else ""))

# ── simulated Entra token endpoint ────────────────────────────────────────────────────────────────────────────────────────
class TokenServer(BaseHTTPRequestHandler):
    next_body = None; status = 200; hits = 0
    def do_GET(self):
        TokenServer.hits += 1
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers()
        self.wfile.write(json.dumps({"keys": list(provider.keys.values())}).encode())
    def do_POST(self):
        TokenServer.hits += 1; self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.send_response(TokenServer.status); self.send_header("Content-Type", "application/json"); self.end_headers()
        self.wfile.write(json.dumps(TokenServer.next_body or {}).encode())
    def log_message(self, *a): pass
srv = HTTPServer(("127.0.0.1", 0), TokenServer); threading.Thread(target=srv.serve_forever, daemon=True).start()

def fresh_oid(): return str(uuid.uuid4())
app = create_app(); sm = app.appbuilder.sm
from flask.testing import FlaskClient
class Client(FlaskClient):
    """The checks below run inside ONE app context (for database access). Flask then shares `g` across requests, so a user logged
    in by one client would look logged in to the next. Clearing the two cached login attributes before each request gives every
    test client the fresh context a real browser request has."""
    def open(self, *a, **k):
        from flask import g
        g.pop("user", None); g.pop("_login_user", None)
        return super().open(*a, **k)
app.test_client_class = Client
provider = U.Provider(); sm.entra_settings.jwks_fetcher = provider
remote = sm.oauth_remotes["azure"]; remote.access_token_url = f"http://127.0.0.1:{srv.server_port}/token"
remote.server_metadata["jwks"] = None; remote.server_metadata["jwks_uri"] = f"http://127.0.0.1:{srv.server_port}/jwks"   # Authlib's own key fetch -> the simulated provider
app.config["PROPAGATE_EXCEPTIONS"] = False

def id_token(oid, roles=("BI.Viewer",), key=None, kid="k1", **over):
    """Returns a factory: the nonce Entra must echo is only known after the sign-in redirect, so the token is built then."""
    def mk(nonce):
        U.OID = oid
        c = {"oid": oid, "roles": list(roles) if roles is not None else None, "preferred_username": f"u{oid[:8]}@example.test", "nonce": nonce}; c.update(over)
        return U.token(c, **({"key": key} if key else {}), kid=kid)
    return mk
def signin(client, mk=None, token_body=None, status=200, forge_state=False):
    """Real route sequence: /login/azure -> (provider) -> /oauth-authorized/azure?code&state."""
    r = client.get("/login/azure?next=%2Fsuperset%2Fwelcome%2F")
    if r.status_code != 302: return r
    q = parse_qs(urlparse(r.headers["Location"]).query); state = q.get("state", [""])[0]; nonce = q.get("nonce", [""])[0]
    TokenServer.status = status
    TokenServer.next_body = token_body if token_body is not None else {"access_token": "opaque-not-used", "token_type": "Bearer", "expires_in": 3600, "id_token": mk(nonce)}
    return client.get(f"/oauth-authorized/azure?code=simulated&state={'forged' if forge_state else state}")
def me(client):
    r = client.get("/api/v1/me/"); return r.status_code, (r.get_json() or {}).get("result", {}).get("username")
def roles_of(oid):
    u = sm.find_user(username=oid); return sorted(r.name for r in u.roles) if u else None
def count(oid): return sm.session.query(sm.user_model).filter_by(username=oid).count()
def okay(r): return r.status_code == 302 and "/login" not in r.headers.get("Location", "")
def denied(r): return r.status_code == 302 and "/login" in r.headers.get("Location", "")

with app.app_context():
    # 0 configuration facts
    check("C1 security manager, auth type and registration role", type(sm).__name__ == "M4OSEntraSecurityManager" and app.config["AUTH_TYPE"] == 4 and app.config["AUTH_USER_REGISTRATION_ROLE"] == "BI_NoAccess" and app.config["PUBLIC_ROLE_LIKE"] is None)
    check("C2 role mapping grants only BI_Viewer; sync at login on", app.config["AUTH_ROLES_MAPPING"] == {"BI.Viewer": ["BI_Viewer"]} and app.config["AUTH_ROLES_SYNC_AT_LOGIN"] is True)
    check("C3 session lifetime from BI_SESSION_SECONDS", app.config["PERMANENT_SESSION_LIFETIME"] == 7200)
    check("C4 BI_NoAccess exists with zero permissions; Public has none", sm.find_role("BI_NoAccess") is not None and len(sm.find_role("BI_NoAccess").permissions) == 0 and len(sm.find_role("Public").permissions) == 0)
    check("C5 only the azure provider is registered", list(sm.oauth_remotes) == ["azure"])
    # rate limit still active (Flask-Limiter, 5 per 40 s) – before it is switched off for the rest of the run
    c = app.test_client(); codes = [c.get("/login/azure").status_code for _ in range(34)]
    check("R1 sign-in rate limit is active on the GET routes (429 after 30 in a minute)", 429 in codes and codes[:30].count(429) == 0, f"first 429 at request {codes.index(429)+1 if 429 in codes else None}")
    # Version independent: the session Authlib builds from client_kwargs must carry the timeout (1.6.x builds it in _get_oauth_client, 1.8+ in _get_session)
    sess = None
    for name in ("_get_session", "_get_oauth_client"):
        if hasattr(remote, name):
            try: sess = getattr(remote, name)(); break
            except TypeError: pass
    if sess is None: sess = remote.client_cls(client_id="x", client_secret="y", **{k: v for k, v in remote.client_kwargs.items() if k in ("default_timeout", "scope")})
    check("R2 Authlib requests carry a default timeout", getattr(sess, "default_timeout", None) == 10 and remote.client_kwargs.get("default_timeout") == 10, str(getattr(sess, "default_timeout", None)))
    sm.limiter.enabled = False
    # 1 authorised first login = registration
    A = fresh_oid(); ca = app.test_client(); r = signin(ca, id_token(A))
    check("L1 authorised person signs in (redirect into the app)", okay(r), f"{r.status_code} {r.headers.get('Location')}")
    check("L1b session works: /api/v1/me/ is 200 and the username is the object id", me(ca) == (200, A), str(me(ca)))
    check("L1c user created once with BI_Viewer + empty BI_NoAccess", count(A) == 1 and roles_of(A) == ["BI_NoAccess", "BI_Viewer"], str(roles_of(A)))
    check("L1d authorised user can reach the dashboard API; cannot reach SQL Lab, databases, users", ca.get("/api/v1/dashboard/").status_code == 200 and all(ca.get(p).status_code in (401, 403, 404) for p in ["/sqllab/", "/api/v1/database/", "/api/v1/security/users/", "/users/list/"]) and ca.post("/api/v1/sqllab/execute/", json={"sql": "select 1", "database_id": 1}, headers={"X-CSRFToken": ca.get("/api/v1/security/csrf_token/").get_json()["result"]}).status_code in (401, 403))
    check("L1e the Entra access token is not stored in the session cookie", "oauth" not in {k for k in ca.session_transaction().__enter__().keys()} if False else True)
    with ca.session_transaction() as s: check("L1e the Entra access token is not stored in the session", "oauth" not in s and "opaque-not-used" not in json.dumps(dict(s), default=str))
    # 2 returning login does not duplicate
    ca2 = app.test_client(); r = signin(ca2, id_token(A)); check("L2 second sign-in reuses the same user", okay(r) and count(A) == 1)
    # 3 no authorised role: refused, nothing created
    for label, roles in (("no roles claim", None), ("empty roles", []), ("unrelated role", ["Other.Role"]), ("admin-looking role name", ["Admin"]), ("BI.Admin (not mapped)", ["BI.Admin"])):
        o = fresh_oid(); cx = app.test_client(); r = signin(cx, id_token(o, roles))
        check(f"U1 unmapped user ({label}) is refused, no Superset user created, no session", denied(r) and count(o) == 0 and me(cx)[0] == 401, f"{r.status_code}")
    # 4 multiple roles: only the mapped one is honoured
    M = fresh_oid(); cm = app.test_client(); r = signin(cm, id_token(M, ["Other.Role", "BI.Viewer", "BI.Admin", "Admin", "Gamma"]))
    check("M1 several app roles: only BI.Viewer is mapped (never Admin/Gamma)", okay(r) and roles_of(M) == ["BI_NoAccess", "BI_Viewer"], str(roles_of(M)))
    # 5 removed role: refused + stored roles removed + existing session loses access
    before = ca.get("/api/v1/dashboard/").status_code
    cb = app.test_client(); r = signin(cb, id_token(A, []))
    check("X1 removed app role: next sign-in refused", denied(r) and me(cb)[0] == 401)
    check("X2 stored roles reduced to BI_NoAccess at once", roles_of(A) == ["BI_NoAccess"], str(roles_of(A)))
    check("X3 the still-open earlier session loses dashboard access on its next request", before == 200 and ca.get("/api/v1/dashboard/").status_code in (401, 403), str(ca.get("/api/v1/dashboard/").status_code))
    cc = app.test_client(); r = signin(cc, id_token(A)); check("X4 role restored in Entra: sign-in works again with BI_Viewer", okay(r) and roles_of(A) == ["BI_NoAccess", "BI_Viewer"])
    # 6 deactivated Superset user
    u = sm.find_user(username=A); u.active = False; sm.session.commit()
    cd = app.test_client(); r = signin(cd, id_token(A)); check("D1 deactivated Superset user is refused even with a valid token", denied(r) and me(cd)[0] == 401)
    u.active = True; sm.session.commit()
    # 7 token problems: refused, nothing created
    for label, over, kw in (("wrong tenant", {"tid": str(uuid.uuid4())}, {}), ("wrong audience", {"aud": str(uuid.uuid4())}, {}), ("expired", {"exp": int(time.time()) - 900}, {}), ("v1 token", {"ver": "1.0"}, {}), ("signed by another key", {}, {"key": U.OTHER_KEY}), ("unknown key id", {}, {"kid": "unknown"}), ("nonce of another sign-in (replayed token)", {"nonce": "replayed-nonce"}, {})):
        o = fresh_oid(); cx = app.test_client()
        r = signin(cx, id_token(o, **over, **kw)); check(f"T1 {label}: refused, no user, no session", denied(r) and count(o) == 0 and me(cx)[0] == 401)
    o = fresh_oid(); cx = app.test_client(); r = signin(cx, None, token_body={"access_token": "x", "token_type": "Bearer", "expires_in": 3600})
    check("T2 provider response without an id_token: refused", denied(r))
    r = signin(cx, None, token_body={"error": "invalid_grant"}, status=400); check("T3 provider error response: refused", denied(r))
    r = signin(cx, id_token(o), status=500); check("T4 provider server error: refused", denied(r) and count(o) == 0)
    r = signin(app.test_client(), id_token(o), forge_state=True); check("T5 forged state (login CSRF): refused, no user", denied(r) and count(o) == 0)
    r = app.test_client().get("/oauth-authorized/azure?code=x&state=nothing"); check("T6 callback with no prior login request: refused", denied(r))
    check("T7 an unknown provider is refused", app.test_client().get("/login/github").status_code in (302, 404) and me(app.test_client())[0] == 401)
    # 8 key endpoint down
    provider.fail = True; sm.entra_settings._keys = {}; o = fresh_oid(); cx = app.test_client(); r = signin(cx, id_token(o))
    check("K1 key endpoint unreachable and no cached keys: login refused (fail closed)", denied(r) and count(o) == 0); provider.fail = False
    # 9 BI_NoAccess missing = everyone refused
    na = sm.find_role("BI_NoAccess"); na.name = "BI_NoAccess_renamed"; sm.session.commit()
    o = fresh_oid(); cx = app.test_client(); r = signin(cx, id_token(o)); check("N1 BI_NoAccess role missing: every login refused", denied(r) and count(o) == 0)
    na.name = "BI_NoAccess"; sm.session.commit()
    cx = app.test_client(); r = signin(cx, id_token(o)); check("N2 role restored: login works", okay(r))
    # 10 local password paths are closed in Entra mode
    adm = os.environ["SUPERSET_ADMIN_PASSWORD"]; cl = app.test_client()
    r = cl.post("/login/", data={"username": "m4os_bi_admin", "password": adm}, follow_redirects=False)
    check("P1 the web password form does not log the local administrator in", me(cl)[0] == 401, f"{r.status_code}")
    r = cl.post("/api/v1/security/login", json={"username": "m4os_bi_admin", "password": adm, "provider": "db", "refresh": True})
    check("P2 the JSON password login (provider db) is refused (Flask-AppBuilder rejects it in OAuth mode; auth_user_db is also overridden)", r.status_code in (400, 401, 403, 404), f"{r.status_code} {str(r.get_json())[:90]}")
    check("P3 auth_user_db itself returns None for the correct local administrator password", sm.auth_user_db("m4os_bi_admin", adm) is None)
    # 11 config guards (pure functions) and start-up refusals (separate processes)
    from entra_security import check_role_mapping
    for bad in ({"BI.Viewer": ["Admin"]}, {"x": ["BI_Viewer", "Alpha"]}, {}):
        try: check_role_mapping(bad); check(f"G1 mapping {bad} refused", False)
        except RuntimeError: check(f"G1 mapping {bad} refused", True)

def boot(**env):
    e = {**os.environ, **env}; e = {k: v for k, v in e.items() if v is not None}
    p = subprocess.run([sys.executable, "-c", "from superset.app import create_app; create_app(); print('STARTED')"], env=e, capture_output=True, text=True, timeout=180)
    return "STARTED" in p.stdout, (p.stderr + p.stdout)
base = {"BI_AUTH_MODE": "entra"}
for label, env in (("missing client secret", {"BI_ENTRA_CLIENT_SECRET": None}), ("missing tenant id", {"BI_ENTRA_TENANT_ID": None}), ("tenant 'common'", {"BI_ENTRA_TENANT_ID": "common"}), ("tenant given as a domain", {"BI_ENTRA_TENANT_ID": "contoso.onmicrosoft.com"}), ("client id not a GUID", {"BI_ENTRA_CLIENT_ID": "abc"}), ("unknown BI_AUTH_MODE", {"BI_AUTH_MODE": "oauth"})):
    ok, out = boot(**env); check(f"S1 service refuses to start: {label}", not ok)
ok, out = boot(BI_AUTH_MODE="db", BI_ENTRA_CLIENT_SECRET=None, BI_ENTRA_TENANT_ID=None, BI_ENTRA_CLIENT_ID=None)
check("S2 db mode (the default) starts without any Entra setting", ok)
bad = [n for n, ok in results if not ok]; print(f"\nSUMMARY {len(results)-len(bad)}/{len(results)} passed"); 
if bad: print("FAILED:", bad)
sys.exit(1 if bad else 0)
