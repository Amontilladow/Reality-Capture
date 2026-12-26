"""M4OS BI: validation of a Microsoft Entra ID (v2.0) ID token. No Superset or Flask import, so it can be unit-tested alone.

Why this exists. Flask-AppBuilder's built-in Azure provider (checked in 5.0.2 and 5.3.1):
  * decodes the ID token WITHOUT verifying its signature unless client_kwargs["verify_signature"] is True (default False);
  * even when True it fetches the COMMON Microsoft key set and calls claims.validate() with no required claims, so issuer,
    audience and tenant are never checked;
  * fetches the key set with requests.get() and no timeout (a slow endpoint would hold a login worker);
  * reads me["email"] directly, which raises KeyError for a v2.0 token without the optional email claim.
This module validates everything itself and fails closed: any doubt returns a DENY reason, never a partial login.
It uses PyJWT (already a Superset dependency, "PyJWT>=2.4,<3") and requests (already installed).
"""
import json
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple

import jwt  # PyJWT
import requests
from jwt.algorithms import RSAAlgorithm

ALLOWED_ALG = "RS256"          # Entra signs with RS256; every other algorithm, including "none" and HMAC, is refused
LEEWAY_SECONDS = 60
JWKS_TTL_SECONDS = 3600        # normal cache life
JWKS_STALE_MAX_SECONDS = 24 * 3600   # a failed refresh may reuse keys up to this old; beyond it, logins are denied
JWKS_UNKNOWN_KID_REFRESH_MIN_SECONDS = 300   # at most one forced refresh per 5 minutes when a kid is not found (key rotation)
_UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


class EntraDenied(Exception):
    """Login refused. .reason is a short stable code (safe to log); never contains token content."""
    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


@dataclass
class EntraSettings:
    tenant_id: str
    client_id: str
    authority: str = "https://login.microsoftonline.com"
    jwks_fetcher: Optional[Callable[[], Dict[str, Any]]] = None   # tests inject this; production uses HTTPS to the tenant's own key URL
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)
    _keys: Dict[str, Any] = field(default_factory=dict, repr=False)
    _fetched_at: float = 0.0
    _last_forced: float = 0.0

    def __post_init__(self):
        if not _UUID.match(self.tenant_id or ""):
            raise ValueError("BI_ENTRA_TENANT_ID must be a tenant GUID (not 'common', 'organizations' or a domain name)")
        if not _UUID.match(self.client_id or ""):
            raise ValueError("BI_ENTRA_CLIENT_ID must be an application (client) GUID")
        self.tenant_id = self.tenant_id.lower()
        self.client_id = self.client_id.lower()

    @property
    def issuer(self) -> str:
        return f"https://login.microsoftonline.com/{self.tenant_id}/v2.0"

    @property
    def jwks_url(self) -> str:
        return f"{self.authority}/{self.tenant_id}/discovery/v2.0/keys"


def _fetch_remote(settings: EntraSettings) -> Dict[str, Any]:
    if settings.jwks_fetcher is not None:
        return settings.jwks_fetcher()
    r = requests.get(settings.jwks_url, timeout=(3, 5))
    r.raise_for_status()
    return r.json()


def _load_keys(settings: EntraSettings, force: bool = False) -> None:
    """Refresh the key cache. Called with the lock held."""
    now = time.time()
    fresh = settings._keys and (now - settings._fetched_at) < JWKS_TTL_SECONDS
    if fresh and not force:
        return
    try:
        doc = _fetch_remote(settings)
        keys = {k["kid"]: k for k in doc.get("keys", []) if k.get("kty") == "RSA" and k.get("kid") and k.get("use", "sig") == "sig"}
        if not keys:
            raise ValueError("key set has no usable signing keys")
        settings._keys, settings._fetched_at = keys, now
    except Exception:
        # keep serving older keys for a while if the endpoint is down, but never past the stale limit
        if not settings._keys or (now - settings._fetched_at) > JWKS_STALE_MAX_SECONDS:
            settings._keys = {}
            raise EntraDenied("jwks_unavailable")


def _key_for(settings: EntraSettings, kid: str):
    with settings._lock:
        _load_keys(settings)
        if kid not in settings._keys:
            now = time.time()
            if now - settings._last_forced >= JWKS_UNKNOWN_KID_REFRESH_MIN_SECONDS:
                settings._last_forced = now
                _load_keys(settings, force=True)
        jwk = settings._keys.get(kid)
    if jwk is None:
        raise EntraDenied("unknown_signing_key")
    return RSAAlgorithm.from_jwk(json.dumps(jwk))


def validate_id_token(token: str, settings: EntraSettings) -> Dict[str, Any]:
    """Return the verified claims, or raise EntraDenied."""
    if not isinstance(token, str) or token.count(".") != 2 or len(token) > 16384:
        raise EntraDenied("malformed_token")
    try:
        header = jwt.get_unverified_header(token)
    except jwt.PyJWTError:
        raise EntraDenied("malformed_token")
    if header.get("alg") != ALLOWED_ALG:
        raise EntraDenied("algorithm_not_allowed")
    kid = header.get("kid")
    if not kid or not isinstance(kid, str):
        raise EntraDenied("missing_key_id")
    key = _key_for(settings, kid)
    try:
        claims = jwt.decode(
            token, key=key, algorithms=[ALLOWED_ALG], audience=settings.client_id, issuer=settings.issuer, leeway=LEEWAY_SECONDS,
            options={"require": ["exp", "iat", "nbf", "iss", "aud", "sub"], "verify_signature": True, "verify_exp": True,
                     "verify_nbf": True, "verify_iat": True, "verify_aud": True, "verify_iss": True},
        )
    except jwt.ExpiredSignatureError:
        raise EntraDenied("token_expired")
    except jwt.InvalidAudienceError:
        raise EntraDenied("wrong_audience")
    except jwt.InvalidIssuerError:
        raise EntraDenied("wrong_issuer")
    except jwt.MissingRequiredClaimError:
        raise EntraDenied("missing_required_claim")
    except jwt.InvalidTokenError:
        raise EntraDenied("invalid_token")
    if str(claims.get("tid", "")).lower() != settings.tenant_id:
        raise EntraDenied("wrong_tenant")
    if claims.get("ver") != "2.0":
        raise EntraDenied("wrong_token_version")
    oid = claims.get("oid")
    if not isinstance(oid, str) or not _UUID.match(oid):
        raise EntraDenied("missing_object_id")
    return claims


def userinfo_from_claims(claims: Dict[str, Any]) -> Dict[str, Any]:
    """Map verified claims to the dict Flask-AppBuilder expects. username is the immutable object id, never an e-mail address."""
    email = claims.get("email") or claims.get("upn") or claims.get("preferred_username")
    if not isinstance(email, str) or "@" not in email or len(email) > 254:
        raise EntraDenied("no_usable_email")
    roles = claims.get("roles", [])
    if roles is None:
        roles = []
    if not isinstance(roles, list) or not all(isinstance(r, str) for r in roles):
        raise EntraDenied("malformed_roles_claim")
    name = claims.get("name") if isinstance(claims.get("name"), str) else ""
    return {
        "username": claims["oid"].lower(),
        "email": email.lower(),
        "first_name": (claims.get("given_name") or (name.split(" ")[0] if name else ""))[:64],
        "last_name": (claims.get("family_name") or (" ".join(name.split(" ")[1:]) if name else ""))[:64],
        "role_keys": roles,
    }
