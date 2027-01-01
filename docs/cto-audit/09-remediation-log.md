# Remediation log

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

| ID | Change | Test | Status |
|---|---|---|---|
| R-01 | IFC import reads element relationships once per file | equivalence test on IFC4 and IFC2X3; timings in 04 | deployed |
| R-02 | Bulk drawing import keeps the package on disk and unpacks one drawing at a time | unit tests; small real RAR | deployed |
| R-03 | Read links take their content type from the file extension | unit tests | deployed |
| R-04 | Sign-in and password reset handling tightened | unit tests and authentication stack suite | deployed |

| R-06 | Invitation links stored as digests; tokens removed from error logs; a deactivated invitee can no longer accept; sign-in locks an address for 15 minutes after 3 failures (first 10, lowered to 3 on the owner's instruction) | unit, database and stack suites | deployed as 4c5888b; lockout verified in production, invitation changes not yet used there |
| R-07 | A used session renewal token presented again after a minute ends every session of that account | stack test | deployed as ccc2da4, health verified |
| R-08 | Test: another company, with this company's ids, on every route and method, reads nothing and changes nothing (write requests carry empty bodies) | stack test | merged with 89d4879 |
| R-09 | New passwords need at least 12 characters (was 8); existing passwords unaffected | web, unit and stack suites | deployed as 89d4879, verified in production |
| R-05 | Cloudflare m4os.com: minimum TLS 1.0 to 1.2; Always Use HTTPS on. Rollback: restore the previous values | TLS 1.1 refused, HTTP redirects, web and API answer | applied and verified |

Deployed 2027-01-01 as commit 5f74d31. Production health and error logs were checked after the deploy. The changed behaviour itself has not been exercised with a real account in production, so none is closed.
