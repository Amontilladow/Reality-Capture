"""Local unit tests for entra_tokens.py with SIMULATED provider data (no network, no Entra tenant, no Superset).
Run: python -I -m unittest entra_unit_tests -v      (from this directory; needs PyJWT, cryptography, requests)
All identifiers below are random test GUIDs generated at import time."""
import base64, json, time, unittest, uuid
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives import serialization
from jwt.algorithms import RSAAlgorithm
import entra_tokens as et

TENANT, CLIENT, OID = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
def new_key(): return rsa.generate_private_key(public_exponent=65537, key_size=2048)
KEY, OTHER_KEY = new_key(), new_key()
def jwk(key, kid):
    d = json.loads(RSAAlgorithm.to_jwk(key.public_key())); d.update(kid=kid, use="sig", alg="RS256"); return d
def pem(key): return key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
def claims(**over):
    now = int(time.time())
    c = {"iss": f"https://login.microsoftonline.com/{TENANT}/v2.0", "aud": CLIENT, "sub": "sub-" + OID[:8], "oid": OID, "tid": TENANT,
         "ver": "2.0", "iat": now, "nbf": now, "exp": now + 3600, "name": "Test Person", "preferred_username": "test.person@example.test",
         "roles": ["BI.Viewer"]}
    c.update(over)
    return {k: v for k, v in c.items() if v is not None}
def token(over=None, key=KEY, kid="k1", alg="RS256", headers=None):
    return jwt.encode(claims(**(over or {})), pem(key), algorithm=alg, headers={"kid": kid, **(headers or {})})
class Provider:
    """A simulated key endpoint with call counting and a switchable failure."""
    def __init__(self): self.keys = {"k1": jwk(KEY, "k1")}; self.calls = 0; self.fail = False
    def __call__(self):
        self.calls += 1
        if self.fail: raise RuntimeError("endpoint down")
        return {"keys": list(self.keys.values())}
def settings(p=None): 
    p = p or Provider(); return et.EntraSettings(TENANT, CLIENT, jwks_fetcher=p), p
def deny(tc, tok, st, reason):
    with tc.assertRaises(et.EntraDenied) as cm: et.validate_id_token(tok, st)
    tc.assertEqual(cm.exception.reason, reason)

class Valid(unittest.TestCase):
    def test_valid_token(self):
        st, _ = settings(); c = et.validate_id_token(token(), st); self.assertEqual(c["oid"], OID)
        ui = et.userinfo_from_claims(c)
        self.assertEqual(ui["username"], OID); self.assertEqual(ui["email"], "test.person@example.test"); self.assertEqual(ui["role_keys"], ["BI.Viewer"])
        self.assertEqual((ui["first_name"], ui["last_name"]), ("Test", "Person"))
    def test_email_claim_preferred_and_username_is_oid_not_email(self):
        st, _ = settings(); ui = et.userinfo_from_claims(et.validate_id_token(token({"email": "Mail@Example.Test"}), st))
        self.assertEqual(ui["email"], "mail@example.test"); self.assertNotIn("@", ui["username"])
    def test_no_email_claims_denied_not_keyerror(self):
        st, _ = settings(); c = et.validate_id_token(token({"preferred_username": None}), st)
        with self.assertRaises(et.EntraDenied) as cm: et.userinfo_from_claims(c)
        self.assertEqual(cm.exception.reason, "no_usable_email")
    def test_no_roles_claim_gives_empty_list(self):
        st, _ = settings(); self.assertEqual(et.userinfo_from_claims(et.validate_id_token(token({"roles": None}), st))["role_keys"], [])
    def test_multiple_roles_kept_in_order(self):
        st, _ = settings(); self.assertEqual(et.userinfo_from_claims(et.validate_id_token(token({"roles": ["BI.Viewer", "Other.Role", "BI.Admin"]}), st))["role_keys"], ["BI.Viewer", "Other.Role", "BI.Admin"])
    def test_malformed_roles(self):
        st, _ = settings()
        for bad in ("BI.Viewer", [1, 2], {"a": 1}, [["x"]]):
            c = et.validate_id_token(token({"roles": bad}), st)
            with self.assertRaises(et.EntraDenied): et.userinfo_from_claims(c)

class Rejections(unittest.TestCase):
    def setUp(self): self.st, self.p = settings()
    def test_wrong_tenant_in_token(self): deny(self, token({"tid": str(uuid.uuid4())}), self.st, "wrong_tenant")
    def test_wrong_issuer(self): deny(self, token({"iss": f"https://login.microsoftonline.com/{uuid.uuid4()}/v2.0"}), self.st, "wrong_issuer")
    def test_v1_issuer(self): deny(self, token({"iss": f"https://sts.windows.net/{TENANT}/"}), self.st, "wrong_issuer")
    def test_wrong_audience(self): deny(self, token({"aud": str(uuid.uuid4())}), self.st, "wrong_audience")
    def test_expired(self): deny(self, token({"exp": int(time.time()) - 600}), self.st, "token_expired")
    def test_not_yet_valid(self): deny(self, token({"nbf": int(time.time()) + 600, "iat": int(time.time()) + 600}), self.st, "invalid_token")
    def test_missing_exp(self): deny(self, token({"exp": None}), self.st, "missing_required_claim")
    def test_missing_aud(self): deny(self, token({"aud": None}), self.st, "missing_required_claim")
    def test_wrong_version(self): deny(self, token({"ver": "1.0"}), self.st, "wrong_token_version")
    def test_missing_oid(self): deny(self, token({"oid": None}), self.st, "missing_object_id")
    def test_non_guid_oid(self): deny(self, token({"oid": "not-a-guid"}), self.st, "missing_object_id")
    def test_signed_by_another_key_same_kid(self): deny(self, token(key=OTHER_KEY), self.st, "invalid_token")
    def test_unknown_kid(self): deny(self, token(kid="nope"), self.st, "unknown_signing_key")
    def test_missing_kid(self):
        t = jwt.encode(claims(), pem(KEY), algorithm="RS256"); deny(self, t, self.st, "missing_key_id")
    def test_alg_none(self):
        h = base64.urlsafe_b64encode(json.dumps({"alg": "none", "typ": "JWT", "kid": "k1"}).encode()).rstrip(b"=").decode()
        b = base64.urlsafe_b64encode(json.dumps(claims()).encode()).rstrip(b"=").decode(); deny(self, f"{h}.{b}.", self.st, "algorithm_not_allowed")
    def test_hs256_with_public_key_as_secret(self):
        pub = serialization.PublicFormat.SubjectPublicKeyInfo
        secret = KEY.public_key().public_bytes(serialization.Encoding.PEM, pub)
        h = base64.urlsafe_b64encode(json.dumps({"alg": "HS256", "typ": "JWT", "kid": "k1"}).encode()).rstrip(b"=").decode()
        b = base64.urlsafe_b64encode(json.dumps(claims()).encode()).rstrip(b"=").decode()
        import hmac, hashlib
        sig = base64.urlsafe_b64encode(hmac.new(secret, f"{h}.{b}".encode(), hashlib.sha256).digest()).rstrip(b"=").decode()
        deny(self, f"{h}.{b}.{sig}", self.st, "algorithm_not_allowed")
    def test_tampered_payload(self):
        h, b, s = token().split("."); pl = json.loads(base64.urlsafe_b64decode(b + "==")); pl["roles"] = ["BI.Admin"]
        b2 = base64.urlsafe_b64encode(json.dumps(pl).encode()).rstrip(b"=").decode(); deny(self, f"{h}.{b2}.{s}", self.st, "invalid_token")
    def test_garbage(self):
        for t in ("", "abc", "a.b", "a.b.c", None, 123, "x" * 20000): deny(self, t, self.st, "malformed_token") if t not in ("a.b.c",) else None
    def test_garbage_three_parts(self): deny(self, "a.b.c", self.st, "malformed_token")
    def test_settings_reject_common_and_domain(self):
        for bad in ("common", "organizations", "contoso.onmicrosoft.com", ""):
            with self.assertRaises(ValueError): et.EntraSettings(bad, CLIENT)
        with self.assertRaises(ValueError): et.EntraSettings(TENANT, "not-a-guid")
    def test_leeway_allows_small_clock_skew(self):
        st, _ = settings(); now = int(time.time()); self.assertTrue(et.validate_id_token(token({"nbf": now + 30, "iat": now + 30}), st))

class KeyHandling(unittest.TestCase):
    def test_key_set_cached(self):
        st, p = settings()
        for _ in range(5): et.validate_id_token(token(), st)
        self.assertEqual(p.calls, 1)
    def test_rotation_new_kid_triggers_one_refresh(self):
        st, p = settings(); et.validate_id_token(token(), st)
        p.keys["k2"] = jwk(OTHER_KEY, "k2"); self.assertTrue(et.validate_id_token(token(key=OTHER_KEY, kid="k2"), st)); self.assertEqual(p.calls, 2)
    def test_unknown_kid_refresh_is_rate_limited(self):
        st, p = settings(); et.validate_id_token(token(), st)
        for _ in range(5): 
            with self.assertRaises(et.EntraDenied): et.validate_id_token(token(kid="zzz"), st)
        self.assertLessEqual(p.calls, 2)
    def test_endpoint_down_no_cache_denies(self):
        st, p = settings(); p.fail = True; deny(self, token(), st, "jwks_unavailable")
    def test_endpoint_down_stale_cache_used_then_denied(self):
        st, p = settings(); et.validate_id_token(token(), st); p.fail = True
        st._fetched_at -= et.JWKS_TTL_SECONDS + 5; self.assertTrue(et.validate_id_token(token(), st))      # stale but inside the 24 h limit
        st._fetched_at -= et.JWKS_STALE_MAX_SECONDS; deny(self, token(), st, "jwks_unavailable")           # beyond the limit
    def test_empty_key_set_denies(self):
        st, p = settings(); p.keys = {}; deny(self, token(), st, "jwks_unavailable")
    def test_jwks_url_is_tenant_specific_and_https(self):
        st, _ = settings(); self.assertEqual(st.jwks_url, f"https://login.microsoftonline.com/{TENANT}/discovery/v2.0/keys")

if __name__ == "__main__": unittest.main()
