# M4OS Public API Key Lifecycle: Implementation and Migration Plan

Status: PLAN FOR APPROVAL. No code, migration or configuration for this plan has been written. Prepared 3 December 2026. Nothing is pushed.

## 1. Policy to implement (owner decisions, 3 December 2026)

1.1 Revoke a key when its creator is deactivated.

1.2 Revoke a key when its creator loses API-key administration privileges, unless ownership is transferred first.

1.3 New keys expire after 365 days by default.

1.4 Existing legacy integrations must not unexpectedly expire or stop during the initial rollout.

1.5 An ownership-transfer and rotation procedure is provided.

## 2. Current state (verified in the code and schema)

2.1 `api_keys` has `created_by`, `revoked_at`, `revoked_by`, `last_used_at` and (migration 107) `project_access`. It has no expiry, no owner distinct from the creator, and no revocation reason.

2.2 Key administration (`/api-keys`) is `@Roles('company_admin')`, a minimum-weight check, so in practice only Company Admin and Super Admin. Only a Super Admin can change roles or deactivate users (`users.service.ts`).

2.3 `ApiKeyAuthGuard` reads the database on every request (no cache, no Redis), selecting `revoked_at IS NULL`. A revocation therefore takes effect on the next request.

2.4 `created_by` is declared `NOT NULL` with `ON DELETE SET NULL`, which contradicts itself: hard-deleting a user who created a key would fail. Users are deactivated, not deleted, in normal operation; noted for the later cleanup migration.

2.5 Legacy keys (every key created before 107) are `legacy_all`, behave as company-wide in `log` mode, and are refused on project routes only in `enforce` mode.

## 3. Design

3.1 Administration privilege. A single constant, `API_KEY_ADMIN_ROLES = [super_admin, company_admin]`, used by the controller guard, the lifecycle hooks and the transfer validation, so the three can never drift. The audit-endpoint approach (an exact role list, not a weight) is reused.

3.2 Ownership. New column `owner_user_id` (nullable foreign key to `users`, backfilled from `created_by`). `created_by` stays immutable as the audit record of who issued the key. The owner is who is accountable for the key and whose status governs it.

3.3 Revocation on owner change. In the same database transaction as the role change or deactivation in `UsersService`, every active key owned by that user is revoked with `revoked_reason` set to `owner_deactivated` or `owner_lost_privilege`, `revoked_by` set to the acting administrator, and an audit row written. The same-transaction rule means a failure of either rolls back both.

3.4 Transfer first. The role-change and deactivation requests accept an optional `transferApiKeysTo` user id. When supplied, ownership of the departing user's active keys moves to that user in the same transaction and nothing is revoked. The target must be in the same company, active, and hold a role in `API_KEY_ADMIN_ROLES`. A dedicated endpoint `POST /api-keys/:id/owner` transfers a single key. A pre-flight `GET /users/:id/api-key-impact` returns the number and names of keys that would be revoked or transferred, so the administrator sees the effect before confirming.

3.5 Defence in depth. `ApiKeyAuthGuard` also requires, for keys flagged `lifecycle_enforced`, that the owner is active and still holds an administration role. This covers a missed hook, a direct database change or a deleted user. It is the check that makes the policy hold even if application code around it fails.

3.6 Expiry. New column `expires_at` (nullable). New keys receive `now() + 365 days` by default (`API_KEY_DEFAULT_EXPIRY_DAYS=365`). An administrator may request a shorter period when creating a key. A longer period than 365 days needs a new owner decision (question Q2). The guard adds `AND (expires_at IS NULL OR expires_at > now())` and returns `401 API_KEY_EXPIRED`, a distinct code so an integrator can diagnose it.

3.7 Warnings. Owner and Company Admins are notified at 30, 7 and 1 days before expiry through the existing notification engine. Authenticated Public API responses add the header `X-API-Key-Expires-In-Days` when fewer than 30 days remain. Both are additive and break no client.

3.8 Rotation. `POST /api-keys/:id/rotate` creates a successor with the same name suffix, projects, scopes and owner and a fresh 365-day expiry, returns its secret once, and sets the old key's `expires_at` to now plus an overlap window (default 72 hours, maximum 30 days, requested by the administrator). Both keys work during the overlap, so an integration can switch without downtime. `rotated_from` links the pair for the audit trail. Rotating a key that already has a successor is refused.

3.9 Legacy keys, protecting existing integrations. Migration 108 marks every existing key `lifecycle_enforced = false` and leaves `expires_at` null. Consequences: no legacy key expires, and the owner-status check in 3.5 does not apply to it. New keys get `lifecycle_enforced = true`. The creator-deactivation and privilege-loss revocation in 3.3 does apply to legacy keys only through the explicit hook, and only in `enforce` mode of `API_KEY_LIFECYCLE_MODE` (see 3.10), so no legacy key can be revoked by the first deploy.

3.10 Rollout mode, same pattern as the other controls. `API_KEY_LIFECYCLE_MODE=off|log|enforce`, default `log`. In `log`, the hooks and the guard compute the decision and log what they would have revoked, but revoke nothing and block nothing, for legacy keys. For keys created after 108 the policy is always enforced, as scoped keys already are.

3.11 Legacy conversion path (separate approvals, in order).

3.11.1 Inventory (read-only): per company, count of keys, creation dates, last used, owner status and role. Dormant keys (never used, or unused for 90 days) are flagged.

3.11.2 Owner notices: each legacy key's owner and the Company Admins are told that the key has no expiry and will be asked to rotate.

3.11.3 Rotation by the integrator at a time they choose. The rotation tool in 3.8 produces a scoped, expiring successor and puts the legacy key into a short overlap. This both converts the key to a project scope and gives it an expiry.

3.11.4 Optional sunset: only on a later explicit owner decision, a dated expiry for keys that were not rotated (proposed: not earlier than 180 days after rollout, announced at least 60 days ahead). Nothing in the first rollout sets one.

## 4. Migration 108 (new, additive, idempotent, not 106 or 107)

4.1 Adds to `api_keys`: `owner_user_id uuid references users(id) on delete set null`, `expires_at timestamptz`, `revoked_reason text`, `rotated_from uuid references api_keys(id) on delete set null`, `lifecycle_enforced boolean`. Backfill: `owner_user_id = created_by`, `lifecycle_enforced = false` for existing rows, then the column default becomes `true`.

4.2 No change to existing rows beyond the backfill, no policy change, no drop. Rollback drops the five columns after confirming that no key depends on them; it is documented with the migration.

4.3 It depends on 107 (same table) and must be applied only after 107. It is not part of R1 or R2 (see the deployment plan) and needs its own approval (Gate C).

## 5. Code changes (after approval)

5.1 `ApiKeysService`: create with expiry and owner; `transferOwnership`, `rotate`, `revokeForOwner(companyId, ownerId, reason, actingUserId, tx)`, `impactForUser`.

5.2 `UsersService.update` and `deactivate`: call the revocation hook inside the existing transaction; accept `transferApiKeysTo`.

5.3 `ApiKeyAuthGuard`: expiry and owner-status checks, gated by `lifecycle_enforced` and the mode.

5.4 `ApiKeysController`: rotate, transfer, impact endpoints; `CreateApiKeyDto` gains optional `expiresInDays` (1 to 365).

5.5 Web `DeveloperSettingsPage`: expiry column, "Rotate", "Transfer owner", expiry warnings; the user-management dialog shows the impact pre-flight before a demotion or deactivation.

5.6 Config: `API_KEY_LIFECYCLE_MODE`, `API_KEY_DEFAULT_EXPIRY_DAYS`, `API_KEY_ROTATION_OVERLAP_HOURS`.

## 6. Test plan (real PostgreSQL, disposable local database only)

6.1 Expiry: key valid before and rejected after `expires_at` (boundary at the second), default 365 days, shorter period honoured, more than 365 refused, null expiry (legacy) never rejected.

6.2 Owner lifecycle: deactivating the owner revokes their active keys at once; demotion from Company Admin to any other role revokes; demotion between two non-administration roles does not apply (owner could not hold keys); transfer-first leaves the keys active; transfer to an inactive user, a non-administrator, or a user of another company is refused; a failure in the revocation rolls back the role change.

6.3 Defence in depth: change the owner's role directly in the database and confirm the next key request is refused for an enforced key and allowed for a legacy key in `log` mode.

6.4 Rotation: successor works immediately; old key works during the overlap and not after; second rotation of the same key refused; rotation preserves projects and scopes; overlap above 30 days refused.

6.5 Legacy protection: with `API_KEY_LIFECYCLE_MODE=log`, deactivating the creator of a legacy key revokes nothing and logs the would-be revocation; with `enforce`, it revokes.

6.6 Independence from Redis: every check above passes with Redis stopped.

6.7 Isolation: a company's administrator cannot transfer, rotate or read another company's keys (RLS and service checks); invalid UUIDs return 400.

6.8 Migration 108 on a database built from migrations 001 to 105 plus 107: backfill, defaults, idempotence, rollback. 106 stays unexecuted.

6.9 Mutation controls: removing the expiry check, the owner check or the same-transaction revocation must fail at least one test each.

6.10 The existing suites, base-branch comparison, type checks, lint and builds, as in the Phase 2 report.

## 7. Risks of this plan

7.1 A Super Admin demoting a Company Admin who owns an integration key causes that integration to stop unless the key is transferred first. This is the policy the owner chose. The pre-flight in 3.4 and the warning in the dialog are the mitigation.

7.2 A key whose only administrators all leave leaves no valid owner. The transfer target must always be an active administrator, so a company with none cannot complete the transfer; the Super Admin remains the fallback.

7.3 The 365-day default will cause integrations to stop at the first anniversary unless rotated. Warnings at 30, 7 and 1 days and the overlap window are the mitigation.

7.4 The owner-status check adds one join to the API-key lookup. Expected cost is a primary-key lookup; it will be measured the way the session check was.

## 8. Decisions needed before implementation

Q1 Confirm that the owner of a key is its creator by default and may be transferred only to an active Company Admin or Super Admin.

Q2 Is a maximum validity longer than 365 days ever allowed (for example 730 days with a stated reason), or is 365 the ceiling?

Q3 Confirm the rotation overlap defaults (72 hours default, 30 days maximum).

Q4 Confirm that no sunset date is set for legacy keys in this rollout, and that a sunset (3.11.4) will come back to you as a separate decision.

Q5 Who may transfer ownership: Super Admin and Company Admin (proposed), or Super Admin only.

Q6 Approve a new migration 108 and its place in a third release, after 107.
