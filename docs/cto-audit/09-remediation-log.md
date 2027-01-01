# Remediation log

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

| ID | Change | Test | Status |
|---|---|---|---|
| R-01 | IFC import reads element relationships once per file | equivalence test on IFC4 and IFC2X3; timings in 04 | pull request 521 |
| R-02 | Bulk drawing import keeps the package on disk and unpacks one drawing at a time | unit tests; small real RAR | pull request 521 |
| R-03 | Read links take their content type from the file extension | unit tests | pull request 521 |
| R-04 | Sign-in and password reset handling tightened | unit tests and authentication stack suite | pull request 521 |

Not deployed and not yet verified in production. None is closed.
