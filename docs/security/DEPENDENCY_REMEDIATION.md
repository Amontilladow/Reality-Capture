# Dependency security remediation (Phase 5)

Full per-advisory table: [DEPENDENCY_ADVISORIES_2026-12-02.md](DEPENDENCY_ADVISORIES_2026-12-02.md).

## What was changed
`pnpm-workspace.yaml` `overrides:` gained major-scoped selectors (for example `multer@2: '>=2.5.0 <3'`).
Each one raises a transitive package to its patched release **inside the same major**, so no
selector can cross a major. `proxy-addr` (pre-existing) is unchanged. No `package.json` was edited
and no direct dependency was upgraded. Only `pnpm-lock.yaml` and `pnpm-workspace.yaml` changed.

| | Before | After |
|---|---|---|
| Runtime advisories (`pnpm audit --prod`) | 191 (4 critical, 109 high) | 122 (1 critical, 65 high) |
| All advisories | 236 | 144 |

## Regression evidence
After the change: `tsc --noEmit` clean, `nest build` succeeds, API Jest 123 suites / 1463 tests pass,
web `tsc` clean, web Vitest 37 files / 205 tests pass, `vite build` succeeds.
This does **not** replace a staging smoke test of file upload (multer 2.0.2 -> 2.5.0), websockets
(engine.io, ws) and PDF/report generation before production. See rollback in the final report.

## NOT fixed, and why (needs owner approval or is out of deploy scope)
| Package | Why not fixed here | Decision needed |
|---|---|---|
| nodemailer 6.10.1 (direct, API) | patched lines are 7/8/9/10; major | Approve upgrade + test email send (SMTP/OAuth paths) |
| sharp 0.33.5 (direct, API) | patched 0.35.x; major, native binary | Approve upgrade + test capture rendition generation |
| xlsx 0.18.5 (direct, web) | fixed 0.19.3+/0.20.2 are not published on npm | Approve replacing the library (e.g. a maintained fork) or confine to trusted files |
| react-router 6.30.4 | patched only in 7.x | Approve router major migration |
| zod 3.25.76, @nestjs/core 10.4.22, uuid (old lines), minimatch, file-type, tar | patched only in a newer major | Approve per package; NestJS 10 -> 11 is a framework migration |
| vite / vitest / tinypool / esbuild / @vitest/mocker / webpack / tmp / postcss-selector-parser | dev or build tooling only, not in the deployed bundle; vitest UI vulnerability needs the UI server running | Approve tooling major bumps; do not run `vitest --ui` on shared machines |
| @xmldom/xmldom, node-forge, joi, decode-uri-component, image-size, shell-quote, send (mobile) ; tar, ip-address (desktop agent) | not deployed on Render; pinned by Expo / agent toolchains | Upgrade with the next mobile/agent release; do not ship a build to users before then |

Python (`apps/ai-service`, `apps/ifc-service`): `pip-audit` is not installed and was not installed
(rule: no new tools without approval). Candidates noted in the audit: Pillow 10 -> 13,
python-multipart, sentence-transformers. **Not assessed in this phase: REQUIRES OWNER APPROVAL.**

## Ongoing
There is no `.github/dependabot.yml` or scheduled audit job. Recommendation: add Dependabot
(security updates only) and a weekly `pnpm audit --prod` CI job. Not added here (changes CI behaviour;
owner decision).

## Critical advisories investigated (Phase 1B)
1. **shell-quote 1.10.0, GHSA-pqg4-j6r4-53mv** (command injection in `quote()`). Reached only through
   `apps/mobile` > react-native > `@react-native-community/cli` (developer tooling on a build machine).
   Not in api, web or ifc-service (`pnpm why` finds nothing there). **Fixed** with the same-major
   override `shell-quote@1: >=1.11.0 <2` (low risk).
2. **tar 6.2.1, GHSA-23hp-3jrh-7fpw** (decompression DoS on unbounded input). Reached only through
   `apps/agent` > active-win > node-gyp / node-pre-gyp (install-time native build) and `apps/mobile` >
   expo CLI (build tooling). Not in api, web or ifc-service. Attack needs a malicious archive fed to
   an install/build step, not a network request to a deployed service. **Not fixed**: the patched
   line is tar 7 (a major), and node-gyp/cacache are written against tar 6, so forcing it could
   break the agent's native build, which cannot be tested here. REQUIRES OWNER APPROVAL; recommended:
   upgrade active-win/Expo at the next agent and mobile releases, and build the agent only from clean
   CI runners.
