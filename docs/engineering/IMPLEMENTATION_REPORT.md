# Quality gate: implementation report

31 December 2026. The rules are in [QUALITY_GATE.md](QUALITY_GATE.md), the commands in [TESTING_RUNBOOK.md](TESTING_RUNBOOK.md).

## 1. Result

Every pull request is tested as a whole system, and one result, **Quality Gate**, says whether it may be merged. The checks take about 5 minutes. No paid service was added, no production data or credential is used, and the architecture and the production database schema were not changed for testing.

| Phase | Delivered | Pull request |
|---|---|---|
| 1 and 2 | Audit, the gate, coverage floors, full system tests, documentation | #491 |
| 3 and 4 | Critical workflow tests, browser tests | #492 |
| 5 | Blocking dependency audits, code scanning, pinned actions | #494 |
| 5 | `sharp` and `Pillow` upgrades, faster database tests | #495 |
| 6 | Protection of `main` | GitHub setting, and this document |

## 2. Tests

Results on `main` at commit `c8a5d852`. No test failed.

| Suite | Passed | Skipped | Line coverage | Floor |
|---|---|---|---|---|
| API unit | 3,501 | 666, run by the database suite | 70.9% | 70% |
| IFC worker unit | 60 | 6: five run by the database suite, one needs a large file | 73.8% | 73% |
| Web | 2,149 | 0 | 74.3% | 74% |
| AI service | 149 | 1, run by the PDF tools check | 80.8% | 80% |
| Database, real PostgreSQL | 666 | 6, an optional benchmark | | |
| Full system, real API and IFC worker | 55 | 0 | | |
| Browser, desktop and phone | 287 | 0 | | |

The tests were themselves tested: faults were put in on purpose, and the suites caught them.

## 3. Defects found and fixed

1. A pin could not be created from a 3D model element, and each attempt left a pin without an issue behind.
2. Malformed ids and missing or invalid parameters answered with a server error. They now say what is wrong.
3. A refused drawing registration said "upload failed, try again". It now gives the reason.
4. A pin that could not be created, linked or converted in the 3D viewer failed without a message.
5. CI tested the AI service on Python 3.11, while production runs 3.12.
6. The PDF tools check had been broken since 30 December without anyone seeing it.

## 4. Limits

1. The AI service, email, WhatsApp and push notifications are not part of the full system and browser tests.
2. Browser tests use Chromium only. The mobile app has unit tests, but no test on a device.
3. Large IFC files are not tested on pull requests. The fixtures are small, synthetic models.
4. Code scanning reports beside the gate and does not block.
5. Findings accepted until a major upgrade are in `.github/accepted-advisories.json`.
