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
