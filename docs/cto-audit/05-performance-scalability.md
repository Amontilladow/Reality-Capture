# Performance and scalability

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

1. Production API memory was 140 to 230 MB of 512 MB with idle CPU at the time of observation.
2. IFC import time now grows roughly in line with file size (04).
3. 364 foreign keys have no supporting index. This matters only where queries filter or cascade on them; it has not been measured.
4. Load test, local stack, API held to 0.5 CPU and 512 MB (`apps/api/test/capacity/load.mjs`). Each user made one read request per second for 40 seconds across six pages.

| Users | Requests per second | p50 | p95 | p99 | Errors | API resident memory |
|---|---|---|---|---|---|---|
| 10 | 10 | 9 ms | 16 ms | 361 ms | 0 | 225 MB |
| 25 | 25 | 7 ms | 10 ms | 156 ms | 0 | 254 MB |
| 50 | 50 | 6 ms | 10 ms | 77 ms | 0 | 321 MB |
| 100 | 100 | 6 ms | 12 ms | 222 ms | 0 | 469 MB |
| 200 | 200 | 7 ms | 365 ms | 538 ms | 0 | 526 MB |

5. At 200 users memory reaches the instance size, so memory is the first limit seen. The dataset was the small test seed, and database and API shared one machine: production with real data will be slower. Writes and uploads were not load tested.
