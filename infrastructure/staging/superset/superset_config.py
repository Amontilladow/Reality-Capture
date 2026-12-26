"""M4OS BI staging configuration. Every secret comes from the environment; nothing is hard-coded."""
import os
from urllib.parse import quote_plus

def _req(name):
    v = os.environ.get(name)
    if not v:
        raise RuntimeError(f"{name} must be set")
    return v

SECRET_KEY = _req("SUPERSET_SECRET_KEY")
if len(SECRET_KEY) < 32:
    raise RuntimeError("SUPERSET_SECRET_KEY must be at least 32 characters")

SQLALCHEMY_DATABASE_URI = (
    f"postgresql+psycopg2://{quote_plus(_req('META_DB_USER'))}:{quote_plus(_req('META_DB_PASSWORD'))}"
    f"@{_req('META_DB_HOST')}:{os.environ.get('META_DB_PORT', '5432')}/{_req('META_DB_NAME')}?sslmode={os.environ.get('META_DB_SSLMODE', 'require')}"
)
SQLALCHEMY_ENGINE_OPTIONS = {"pool_size": 3, "max_overflow": 2, "pool_pre_ping": True}

# Access: login only. No self-registration, no public role.
# BI_AUTH_MODE selects how people sign in: "db" (default; Superset's own user table, today's behaviour and the break-glass mode)
# or "entra" (Microsoft Entra ID, prepared in Phase 4 S1 and NOT in use). A mode switch is an environment change plus a restart.
BI_AUTH_MODE = os.environ.get("BI_AUTH_MODE", "db").strip().lower()
if BI_AUTH_MODE not in ("db", "entra"):
    raise RuntimeError("BI_AUTH_MODE must be 'db' or 'entra'")
AUTH_USER_REGISTRATION = False
PUBLIC_ROLE_LIKE = None
AUTH_RATE_LIMITED = True
AUTH_RATE_LIMIT = "5 per 40 second"
WTF_CSRF_ENABLED = True
SESSION_COOKIE_SECURE = os.environ.get("SESSION_COOKIE_SECURE", "true") == "true"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
PERMANENT_SESSION_LIFETIME = 60 * 60 * 8
TALISMAN_ENABLED = os.environ.get("TALISMAN_ENABLED", "true") == "true"

# Locked down: no uploads, no template processing, no alerts/reports, no thumbnails (no headless browser exists).
ALLOWED_EXTENSIONS = set()
CSV_EXTENSIONS = set()
EXCEL_EXTENSIONS = set()
COLUMNAR_EXTENSIONS = set()
FEATURE_FLAGS = {"ENABLE_TEMPLATE_PROCESSING": False, "ALERT_REPORTS": False, "THUMBNAILS": False, "DASHBOARD_RBAC": False}
THUMBNAIL_SELENIUM_USER = None

# Caching without Redis: a file cache on the instance. Results are kept for CACHE_SECONDS, then re-queried.
CACHE_SECONDS = int(os.environ.get("CACHE_SECONDS", "300"))
_fs = lambda sub: {"CACHE_TYPE": "FileSystemCache", "CACHE_DIR": f"/tmp/superset_cache/{sub}", "CACHE_DEFAULT_TIMEOUT": CACHE_SECONDS, "CACHE_THRESHOLD": 500}
CACHE_CONFIG = _fs("general")
DATA_CACHE_CONFIG = _fs("data")
FILTER_STATE_CACHE_CONFIG = _fs("filter")
EXPLORE_FORM_DATA_CACHE_CONFIG = _fs("explore")

# Limits matching the database role (15 s statement timeout, 5 connections).
SQLLAB_TIMEOUT = 15
SQLLAB_ASYNC_TIME_LIMIT_SEC = 15
SUPERSET_WEBSERVER_TIMEOUT = 30
ROW_LIMIT = 5000
SQL_MAX_ROW = 5000
DISPLAY_MAX_ROW = 5000
SQLLAB_CTAS_NO_LIMIT = False

# ── Microsoft Entra ID sign-in (BI_AUTH_MODE=entra). Fail closed: any missing setting stops the service from starting; there is
# no fallback to an open or local-password login. Flask-AppBuilder allows ONE login type at a time, so in this mode the local
# password form does not exist; break-glass is "set BI_AUTH_MODE=db and restart" (see docs/staging/BI_ENTRA_SSO_DESIGN.md).
if BI_AUTH_MODE == "entra":
    from flask_appbuilder.security.manager import AUTH_OAUTH
    from entra_security import M4OSEntraSecurityManager, check_role_mapping
    from entra_tokens import EntraSettings

    _tenant, _client, _secret = _req("BI_ENTRA_TENANT_ID"), _req("BI_ENTRA_CLIENT_ID"), _req("BI_ENTRA_CLIENT_SECRET")
    M4OSEntraSecurityManager.entra_settings = EntraSettings(tenant_id=_tenant, client_id=_client)   # validates both are GUIDs
    CUSTOM_SECURITY_MANAGER = M4OSEntraSecurityManager
    AUTH_TYPE = AUTH_OAUTH
    _base = f"https://login.microsoftonline.com/{_tenant.lower()}/oauth2/v2.0"
    OAUTH_PROVIDERS = [{
        "name": "azure", "icon": "fa-windows", "token_key": "access_token",
        "remote_app": {
            "client_id": _client, "client_secret": _secret,
            "api_base_url": "https://graph.microsoft.com/",
            # default_timeout: every request Authlib itself makes (token exchange, key set) is bounded.
            "client_kwargs": {"scope": "openid profile email", "default_timeout": 10},
            "request_token_url": None, "access_token_url": f"{_base}/token", "authorize_url": f"{_base}/authorize",
            # With "openid" in the scope Authlib adds a nonce and parses the ID token itself, which needs the key URL and issuer.
            # That is a FIRST check (signature, nonce, issuer, audience); entra_tokens.py then repeats and tightens it.
            "jwks_uri": f"https://login.microsoftonline.com/{_tenant.lower()}/discovery/v2.0/keys",
            "issuer": f"https://login.microsoftonline.com/{_tenant.lower()}/v2.0",
        },
    }]
    # A first sign-in creates the Superset user (registration) but our manager refuses anyone without an authorised app role
    # BEFORE that happens. The registration role carries no permission at all.
    AUTH_USER_REGISTRATION = True
    AUTH_USER_REGISTRATION_ROLE = "BI_NoAccess"
    AUTH_ROLES_MAPPING = {"BI.Viewer": ["BI_Viewer"]}
    AUTH_ROLES_SYNC_AT_LOGIN = True
    PUBLIC_ROLE_LIKE = None
    # Superset turns the rate limiter off unless SUPERSET_ENV=production, so AUTH_RATE_LIMITED alone may do nothing. Entra mode
    # switches it on explicitly; entra_security.py adds a limit on the GET sign-in routes (Flask-AppBuilder limits POST only).
    RATELIMIT_ENABLED = True
    check_role_mapping(AUTH_ROLES_MAPPING)
    # A shorter session bounds how long a removed person keeps an open session (roles are re-read at every sign-in).
    PERMANENT_SESSION_LIFETIME = int(os.environ.get("BI_SESSION_SECONDS", str(2 * 60 * 60)))
