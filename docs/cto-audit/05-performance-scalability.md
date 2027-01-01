# Performance and scalability

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

1. Production API memory was 140 to 230 MB of 512 MB with idle CPU at the time of observation.
2. IFC import time now grows roughly in line with file size (04).
3. 364 foreign keys have no supporting index. This matters only where queries filter or cascade on them; it has not been measured.
4. **UNVERIFIED:** load tests at 10, 25, 50 and 100 concurrent users, and p50, p95 and p99 response times.
