// Timings shared by the API and documented for the Windows agent (apps/cad-agent). The agent receives the
// lease and heartbeat values from the server on every claim/heartbeat, so they can change without a new build.
export const CAD_LEASE_SECONDS = 120;          // a claim or renewal holds the job this long
export const CAD_LEASE_RENEW_SECONDS = 30;     // the agent renews this often while it works
export const CAD_HEARTBEAT_SECONDS = 30;
export const CAD_OFFLINE_AFTER_SECONDS = 90;   // no heartbeat for this long = offline in the admin view
export const CAD_SWEEP_GRACE_SECONDS = 120;    // added to timeout_seconds before the sweeper takes a job back
export const CAD_RETRY_BACKOFF_BASE_SECONDS = 60;
export const CAD_DEFAULT_TIMEOUT_SECONDS = 1800;
export const CAD_ENROLLMENT_CODE_TTL_HOURS = 24;
export const CAD_UPLOAD_URL_SECONDS = 900;     // presigned PUT/GET lifetime: short, one job only
export const CAD_DWG_FORMAT = 'AC1032';        // AutoCAD 2018 drawing format
/** Small text outputs are downloaded and re-hashed on completion; the DWG too, up to this size. */
export const CAD_VERIFY_DOWNLOAD_MAX_BYTES = 80 * 1024 * 1024;
export const CAD_MAX_OUTPUT_BYTES = 200 * 1024 * 1024;
export const CAD_OUTPUT_KINDS = ['dwg', 'err', 'log', 'metadata'] as const;
export const CAD_REQUIRED_OUTPUT_KINDS = ['dwg', 'err', 'log', 'metadata'] as const;
