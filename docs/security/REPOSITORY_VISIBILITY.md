# Public repository exposure (Phase 4): owner steps

Repository `Amontilladow/Reality-Capture` is **public**. This phase changed no GitHub setting.
Several of the steps below can only be done by the repository owner in GitHub.

## What public visibility exposes today
1. All source, 700+ commits of history, and the CI/CD and Render blueprint (`render.yaml`).
2. `engineering-review/` internal status, backlog, known-issues and launch-readiness documents, and
   `docs/` architecture, role matrix, incident runbook, production checklist, known-issues files.
3. The security audit and this remediation's docs once pushed (they describe weaknesses).
4. Commit author names/emails (3 identities, 2 personal email addresses).
5. Public release `desktop-latest` (GIS Prep Windows zip).

## What depends on it being public (verify before switching)
1. **Desktop download:** `.github/workflows/desktop-exe.yml` publishes the zip as the `desktop-latest`
   pre-release. On a private repo that download needs GitHub sign-in. Move the file to Cloudflare R2
   or another host first if users download without a GitHub account.
2. **Render:** `render.yaml` has no `repo:` line, so the Git connection is set in the Render dashboard.
   A private repo needs Render's GitHub App/deploy key to retain access (usually already authorised).
3. **GitHub Actions:** free private-repo minutes are limited; `windows-latest` builds cost more minutes.
4. **Third-party links** to issues (`Reality-Capture#1`) will stop resolving for outsiders.
5. `post-deploy-health-check.yml` polls the public API URL: unaffected.

## Owner checklist (exact steps)
1. Confirm item 1 above, and that no customer relies on repo URLs.
2. **Rotate first** any credential the audit's secrets register (S-01..S-09) lists as present in the code or
   history. Making the repo private does not un-leak what was already cloned. Rotation of production
   credentials requires your explicit approval and was not done here.
3. GitHub -> Settings -> General -> Danger Zone -> *Change repository visibility* -> *Make private*.
4. Settings -> Collaborators and teams: remove anyone who should not have access; require 2FA.
5. Settings -> Code security: enable Secret scanning and push protection, Dependabot alerts and
   security updates, and Code scanning.
6. Settings -> Branches: protect `main` (PR required, status checks `ci`, no force-push, include admins).
7. Settings -> Actions -> General: restrict to selected actions; set default token to read-only.
8. If history contained secrets, treat them as compromised regardless of visibility.
9. Optionally move `engineering-review/` and audit documents to a private store even after step 3.

## Committed documents of concern
`engineering-review/*`, `docs/PRODUCTION_READINESS_REPORT.md`, `docs/KNOWN_ISSUES_AND_REMEDIATION.md`,
`docs/INCIDENT_AND_RECOVERY_RUNBOOK.md`, `docs/ROLE_PERMISSION_MATRIX.md`, `docs/security/*`.
The original audit report was **not** committed to the repository.
