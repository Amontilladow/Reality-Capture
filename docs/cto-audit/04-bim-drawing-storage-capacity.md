# BIM, drawing and storage capacity

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

## IFC import, measured locally with synthetic files
Worker peak is resident memory. Runs marked 512 were held to a 512 MB limit, like the production worker.

| File | Elements | Limit | Result | Time | Peak |
|---|---|---|---|---|---|
| 5 MB, element-heavy | 5,010 | 512 | ready | 7 s | 300 MB |
| 15 MB, element-heavy | 14,694 | 512 | ready | 7 s | 446 MB |
| 25 MB, element-heavy | 24,339 | 512 | ready | 12 s | 623 MB |
| 50 MB, element-heavy | 48,449 | none | ready | 23 s | 1,002 MB |
| 100 MB, element-heavy | 95,556 | none | ready | 47 s | 1,529 MB |
| 5 MB, geometry-heavy | 59 | 512 | ready | 2 s | 339 MB |
| 10 MB, geometry-heavy | 117 | 512 | ready | 3 s | 446 MB |
| 15 MB, geometry-heavy | 175 | 512 | ready | 4 s | 596 MB |
| 25 MB, geometry-heavy | 291 | 512 | **out of memory** | | 633 MB |
| 50 MB, geometry-heavy | 581 | none | ready | 12 s | 1,424 MB |
| 100 MB, geometry-heavy | 1,162 | none | ready | 25 s | 2,510 MB |

Element-heavy times up to 25 MB were 18 s (10 MB) and 90 s (25 MB) before the fix, and 594 s at 50 MB.
Synthetic files are simpler than real project models. Real models may need more or less memory. The 250 MB, 500 MB and 1 GB sizes are UNTESTED.

## Capacity table
| Component | Configured limit | Tested | Recommended safe limit today | Main bottleneck |
|---|---|---|---|---|
| BIM / IFC | 500 MB | up to 100 MB locally | about 10 MB for any model type | worker memory |
| Individual drawing | floor plan 100 MB, site drawing 200 MB | not load tested | UNVERIFIED | API memory (512 MB) |
| Bulk drawing package | 500 MB, 2,000 entries, 200 MB per file, 2 GB unpacked | unit tests and a small real RAR | UNVERIFIED | local disk and time |
| Document Hub file | 50 MB | not load tested | 50 MB | none found |
| Project storage | no total limit | 1.5 GB in the bucket today | no storage ceiling from R2 | quota counts captures only |
| Concurrent uploads | direct to storage | UNTESTED | UNVERIFIED | |
| Concurrent IFC processing | 1 job at a time | by configuration | 1 | worker memory |

## Storage volume and monthly cost (R2 Standard, first 10 GB free)
| Stored | At $0.015 per GB (existing subscription, to 2027-03-15) | At $0.0185 per GB |
|---|---|---|
| 100 GB | $1.35 | $1.67 |
| 250 GB | $3.60 | $4.44 |
| 500 GB | $7.35 | $9.07 |
| 1 TB | $15.21 | $18.76 |
| 2 TB | $30.57 | $37.70 |

Storage volume itself needs no infrastructure change. Operation charges are extra and small at current traffic. Backups of the files would roughly double the storage cost.
