"""Local verification of the break-glass procedure against the installed Superset (6.1.0). LOCAL ONLY (local throwaway metadata DB).
Procedure under test (see docs/staging/BI_ENTRA_SSO_DESIGN.md section 7):
  1. recovery of a lost administrator password with the Superset command line (works in either mode, no web login needed);
  2. switching sign-in back to Superset's own users by setting BI_AUTH_MODE=db and restarting;
  3. switching to Entra again closes the password path.
Each step runs in its own process because the configuration is read once per process."""
import os, re, subprocess, sys, secrets, uuid, json
assert os.environ.get("META_DB_HOST") in ("127.0.0.1", "localhost")
HERE = os.path.dirname(os.path.abspath(__file__)); PY = sys.executable
SUP = os.path.join(os.path.dirname(PY), "superset")
results = []
def check(n, ok, d=""): results.append(ok); print(("PASS " if ok else "FAIL ") + n + (f" :: {d}" if d else ""))
def run(args, **env):
    e = {**os.environ, **env}; e = {k: v for k, v in e.items() if v is not None}
    return subprocess.run(args, env=e, capture_output=True, text=True, timeout=240)
ENTRA = dict(BI_AUTH_MODE="entra", BI_ENTRA_TENANT_ID=str(uuid.uuid4()), BI_ENTRA_CLIENT_ID=str(uuid.uuid4()), BI_ENTRA_CLIENT_SECRET="local-test-secret-not-real")
DB = dict(BI_AUTH_MODE="db", BI_ENTRA_TENANT_ID=None, BI_ENTRA_CLIENT_ID=None, BI_ENTRA_CLIENT_SECRET=None)
LOGIN = r'''
import os, re, sys
from superset.app import create_app
app = create_app(); app.config["WTF_CSRF_ENABLED"] = False
sm = app.appbuilder.sm
if hasattr(sm, "limiter"): sm.limiter.enabled = False
c = app.test_client()
with app.app_context():
    r = c.post("/login/", data={"username": sys.argv[1], "password": sys.argv[2]}, follow_redirects=False)
    me = c.get("/api/v1/me/"); print("RESULT", r.status_code, me.status_code, type(sm).__name__)
'''
def login(user, pw, **env):
    p = run([PY, "-c", LOGIN, user, pw], **env); m = re.search(r"RESULT (\d+) (\d+) (\w+)", p.stdout); return (int(m.group(2)), m.group(3)) if m else (None, (p.stderr or p.stdout)[-200:])
U = "m4os_bi_admin"; old = os.environ["SUPERSET_ADMIN_PASSWORD"]; new = secrets.token_urlsafe(18); lost2 = "m4os_bi_recovery_" + secrets.token_hex(3); pw2 = secrets.token_urlsafe(18)
check("B1 db mode: the local administrator signs in with the current password", login(U, old, **DB)[0] == 200)
check("B2 db mode: a wrong password is refused", login(U, "wrong-" + old, **DB)[0] == 401)
p = run([SUP, "fab", "reset-password", "--username", U, "--password", new], **DB)
check("B3 CLI reset-password succeeds", p.returncode == 0 and "Password" in p.stdout + p.stderr or p.returncode == 0, (p.stdout + p.stderr)[-90:].strip())
check("B4 after the reset the old password fails and the new one works", login(U, old, **DB)[0] == 401 and login(U, new, **DB)[0] == 200)
p = run([SUP, "fab", "create-admin", "--username", lost2, "--firstname", "Recovery", "--lastname", "Admin", "--email", f"{lost2}@m4os.invalid", "--password", pw2], **DB)
check("B5 CLI create-admin makes a second administrator (for the case where the first is lost)", p.returncode == 0 and login(lost2, pw2, **DB)[0] == 200)
p = run([SUP, "fab", "list-users"], **DB); check("B6 CLI list-users shows both administrators and never a password", U in p.stdout and lost2 in p.stdout and new not in p.stdout and pw2 not in p.stdout)
# the CLI also works while the service is configured for Entra (recovery does not need the web login)
p = run([SUP, "fab", "reset-password", "--username", U, "--password", old], **ENTRA); check("B7 CLI reset-password works while Entra mode is configured", p.returncode == 0)
check("B8 Entra mode: the local administrator's password does NOT sign in", login(U, old, **ENTRA)[0] == 401 and login(U, old, **ENTRA)[1] == "M4OSEntraSecurityManager")
check("B9 back to db mode: the same password signs in again (the switch is just the environment variable)", login(U, old, **DB) == (200, "SupersetSecurityManager"))
# an Entra-created user (GUID username, no password) cannot be used for a password login in db mode
o = str(uuid.uuid4()); 
mk = r'''
import sys
from superset.app import create_app
app = create_app()
with app.app_context():
    sm = app.appbuilder.sm; r = sm.find_role("BI_NoAccess"); u = sm.add_user(sys.argv[1], "Entra", "User", sys.argv[1] + "@example.test", r, password=None) if not sm.find_user(username=sys.argv[1]) else None
    print("MADE")
'''
p = run([PY, "-c", mk, o], **ENTRA)
check("B10 an Entra-created user cannot sign in with a password in db mode (empty or unknown password)", login(o, "", **DB)[0] == 401 and login(o, "anything", **DB)[0] == 401)
bad = results.count(False); print(f"\nSUMMARY {len(results)-bad}/{len(results)} passed"); sys.exit(1 if bad else 0)
