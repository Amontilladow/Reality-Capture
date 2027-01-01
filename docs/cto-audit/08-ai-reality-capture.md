# AI, OCR and Reality Capture

*M4OS CTO audit, cycle 1. Dated 2027-01-01. Labels: VERIFIED (observed or tested), CONFIGURED (read from code or settings), UNVERIFIED.*

1. The API logs at every start that the configured AI provider is unavailable because its key is not set (VERIFIED in production logs). Features that depend on that provider do not work until the key is supplied.
2. **UNVERIFIED:** OCR accuracy, reality capture processing, AI service behaviour and retrieval isolation between companies.
