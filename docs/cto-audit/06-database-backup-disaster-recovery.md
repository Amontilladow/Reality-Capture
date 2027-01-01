# Database, backup and disaster recovery

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

1. 149 migrations apply cleanly to an empty database (VERIFIED locally).
2. Production database: basic 256 MB, 15 GB disk, autoscaling off, no high availability, no connection pooler (CONFIGURED).
3. The database accepts no external connections. Production data was therefore not queried.
4. The queue has no persistence: queued jobs are lost if it restarts.
5. No separate backup or versioning of stored files was found.
6. **UNVERIFIED:** database backup schedule, point-in-time recovery window, a restore test, RPO and RTO.
