"""M4OS BI: Superset security manager for Microsoft Entra ID sign-in. Fail closed.

Rules enforced here (in addition to the token checks in entra_tokens.py):
  1. A person signs in only if the verified token carries at least one app role that is in AUTH_ROLES_MAPPING. Otherwise the
     login is refused BEFORE any Superset user row is created (no stray accounts, no empty session).
  2. A returning user whose token no longer carries an authorised role is refused AND their stored roles are reduced to
     BI_NoAccess at once, so a still-open session loses its permissions on its next request.
  3. Entra can never grant more than the roles in ENTRA_ALLOWED_TARGET_ROLES (startup refuses any other mapping).
  4. If the BI_NoAccess role does not exist, every login is refused (misconfigured: run roles.py).
  5. A deactivated Superset user stays deactivated (Flask-AppBuilder already refuses it).
Only the Azure provider is accepted; any other OAuth provider name is refused.
"""
import logging
import os
from typing import Any, Dict, Optional

from superset.security import SupersetSecurityManager

from entra_tokens import EntraDenied, EntraSettings, _UUID, userinfo_from_claims, validate_id_token

log = logging.getLogger("m4os.entra")
ENTRA_ALLOWED_TARGET_ROLES = frozenset({"BI_Viewer"})
NO_ACCESS_ROLE = "BI_NoAccess"


def check_role_mapping(mapping: Dict[str, list]) -> None:
    bad = {k: v for k, v in mapping.items() if not set(v) <= ENTRA_ALLOWED_TARGET_ROLES}
    if bad:
        raise RuntimeError(f"AUTH_ROLES_MAPPING may only grant {sorted(ENTRA_ALLOWED_TARGET_ROLES)}; refused: {sorted(bad)}")
    if not mapping:
        raise RuntimeError("AUTH_ROLES_MAPPING must not be empty in Entra mode")


class M4OSEntraSecurityManager(SupersetSecurityManager):
    entra_settings: Optional[EntraSettings] = None   # set by superset_config.py

    def get_oauth_user_info(self, provider: str, resp: Dict[str, Any]) -> Dict[str, Any]:
        if provider != "azure" or self.entra_settings is None:
            raise EntraDenied("provider_not_allowed")
        claims = validate_id_token(resp.get("id_token", ""), self.entra_settings)
        return userinfo_from_claims(claims)

    def register_views(self):
        super().register_views()
        # Flask-AppBuilder's AUTH_RATE_LIMITED covers POST only, and the OAuth routes are GET, so without this the sign-in and
        # callback routes (the callback makes an outbound call to Entra) would be unlimited. One shared bucket per client address.
        self.limiter.limit(os.environ.get("BI_LOGIN_RATE", "30 per minute"), methods=["GET"])(self.auth_view.blueprint)

    def auth_user_db(self, username, password):
        """No local-password login while Entra is the sign-in method. Flask-AppBuilder's JSON login endpoint
        (/api/v1/security/login, provider "db") would otherwise still accept the local administrator's password even though the
        web form is gone. Break-glass is BI_AUTH_MODE=db plus a restart, which removes this override."""
        log.warning("local password login refused: Entra mode is active")
        return None

    def set_oauth_session(self, provider, oauth_response):
        """Flask-AppBuilder would copy the Entra access token into the (client-side) session cookie. Nothing here ever calls
        the provider's API again, so nothing is stored."""
        from flask import session
        session["oauth_provider"] = provider

    def auth_user_oauth(self, userinfo):
        username = userinfo.get("username")
        if self.find_role(NO_ACCESS_ROLE) is None:
            log.error("entra login refused: role %s is missing (run roles.py)", NO_ACCESS_ROLE)
            return None
        mapped = set(self.auth_roles_mapping or {})
        authorised = [k for k in userinfo.get("role_keys", []) if k in mapped]
        if not authorised:
            log.warning("entra login refused: no authorised app role (oid=%s)", username)
            self._revoke_existing(username)
            return None
        return super().auth_user_oauth(userinfo)

    def _revoke_existing(self, username: Optional[str]) -> None:
        # Entra users are keyed by their object GUID; local accounts (for example the break-glass administrator) never match.
        if not username or not _UUID.match(str(username)):
            return
        user = self.find_user(username=username)
        no_access = self.find_role(NO_ACCESS_ROLE)
        if user is not None and no_access is not None and [r.name for r in user.roles] != [NO_ACCESS_ROLE]:
            user.roles = [no_access]
            self.session.merge(user)
            self.session.commit()
            log.warning("entra roles removed: user oid=%s reduced to %s", username, NO_ACCESS_ROLE)
