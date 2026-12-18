import * as SQLite from 'expo-sqlite';

export type QueueStatus = 'pending' | 'uploading' | 'uploaded' | 'failed';

export interface QueuedCapture {
  id: string; // client-generated UUID: also used as idempotency key server-side
  projectId: string;
  locationId: string | null;
  captureType: 'photo_360' | 'photo_standard' | 'video';
  phase: string | null;
  title: string | null;
  description: string | null;
  localFileUri: string; // file:// path in the app's document directory
  mimeType: string;
  sizeBytes: number;
  gpsLat: number | null;
  gpsLng: number | null;
  gpsAccuracyM: number | null;
  compassHeadingDeg: number | null;
  capturedAt: string; // ISO timestamp, set at capture time (not upload time)
  status: QueueStatus;
  attempts: number;
  lastError: string | null;
  remoteCaptureId: string | null; // set once the server has registered it
  createdAt: string;
  updatedAt: string;
}

const db = SQLite.openDatabaseSync('engineeringos.db');

export function initDatabase() {
  db.execSync(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS queued_captures (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL,
      location_id TEXT,
      capture_type TEXT NOT NULL,
      phase TEXT,
      title TEXT,
      description TEXT,
      local_file_uri TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      gps_lat REAL,
      gps_lng REAL,
      gps_accuracy_m REAL,
      compass_heading_deg REAL,
      captured_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      remote_capture_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_queued_captures_status ON queued_captures(status);
    CREATE INDEX IF NOT EXISTS idx_queued_captures_project ON queued_captures(project_id);

    CREATE TABLE IF NOT EXISTS queued_issues (
      id TEXT PRIMARY KEY NOT NULL,
      project_id TEXT NOT NULL,
      body_json TEXT NOT NULL,
      photo_uris_json TEXT NOT NULL DEFAULT '[]',
      photos_uploaded INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      remote_issue_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_queued_issues_status ON queued_issues(status);
  `);
}

function rowToQueuedCapture(row: any): QueuedCapture {
  return {
    id: row.id,
    projectId: row.project_id,
    locationId: row.location_id,
    captureType: row.capture_type,
    phase: row.phase,
    title: row.title,
    description: row.description,
    localFileUri: row.local_file_uri,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    gpsLat: row.gps_lat,
    gpsLng: row.gps_lng,
    gpsAccuracyM: row.gps_accuracy_m,
    compassHeadingDeg: row.compass_heading_deg,
    capturedAt: row.captured_at,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    remoteCaptureId: row.remote_capture_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function insertQueuedCapture(item: QueuedCapture) {
  db.runSync(
    `INSERT INTO queued_captures
      (id, project_id, location_id, capture_type, phase, title, description,
       local_file_uri, mime_type, size_bytes, gps_lat, gps_lng, gps_accuracy_m,
       compass_heading_deg, captured_at, status, attempts, last_error, remote_capture_id,
       created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      item.id, item.projectId, item.locationId, item.captureType, item.phase, item.title, item.description,
      item.localFileUri, item.mimeType, item.sizeBytes, item.gpsLat, item.gpsLng, item.gpsAccuracyM,
      item.compassHeadingDeg, item.capturedAt, item.status, item.attempts, item.lastError, item.remoteCaptureId,
      item.createdAt, item.updatedAt,
    ],
  );
}

export function listQueuedCaptures(status?: QueueStatus): QueuedCapture[] {
  const rows = status
    ? db.getAllSync(`SELECT * FROM queued_captures WHERE status = ? ORDER BY created_at DESC`, [status])
    : db.getAllSync(`SELECT * FROM queued_captures ORDER BY created_at DESC`);
  return rows.map(rowToQueuedCapture);
}

export function getQueuedCapture(id: string): QueuedCapture | null {
  const row = db.getFirstSync(`SELECT * FROM queued_captures WHERE id = ?`, [id]);
  return row ? rowToQueuedCapture(row) : null;
}

export function updateQueueStatus(id: string, status: QueueStatus, opts?: { lastError?: string | null; remoteCaptureId?: string | null; incrementAttempts?: boolean }) {
  const now = new Date().toISOString();
  if (opts?.incrementAttempts) {
    db.runSync(
      `UPDATE queued_captures SET status = ?, last_error = ?, attempts = attempts + 1, updated_at = ? WHERE id = ?`,
      [status, opts?.lastError ?? null, now, id],
    );
  } else {
    db.runSync(
      `UPDATE queued_captures SET status = ?, last_error = ?, remote_capture_id = COALESCE(?, remote_capture_id), updated_at = ? WHERE id = ?`,
      [status, opts?.lastError ?? null, opts?.remoteCaptureId ?? null, now, id],
    );
  }
}

export function deleteQueuedCapture(id: string) {
  db.runSync(`DELETE FROM queued_captures WHERE id = ?`, [id]);
}

export function countByStatus(): Record<QueueStatus, number> {
  const rows = db.getAllSync(`SELECT status, COUNT(*) as n FROM queued_captures GROUP BY status`) as {
    status: QueueStatus;
    n: number;
  }[];
  const counts: Record<QueueStatus, number> = { pending: 0, uploading: 0, uploaded: 0, failed: 0 };
  for (const r of rows) counts[r.status] = r.n;
  return counts;
}

// ── Issues raised on the phone, waiting to be sent ─────────────────────────────────────────────────────────

export interface QueuedIssue {
  id: string;
  projectId: string;
  body: Record<string, unknown>; // the request body for POST /projects/:id/issues
  photoUris: string[]; // permanent file:// copies in app storage
  photosUploaded: number; // how many of photoUris are already attached to the remote issue
  status: QueueStatus;
  attempts: number;
  lastError: string | null;
  remoteIssueId: string | null; // set the moment the server confirms the issue exists
  createdAt: string;
  updatedAt: string;
}

function rowToQueuedIssue(row: any): QueuedIssue {
  return {
    id: row.id,
    projectId: row.project_id,
    body: JSON.parse(row.body_json),
    photoUris: JSON.parse(row.photo_uris_json),
    photosUploaded: row.photos_uploaded,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    remoteIssueId: row.remote_issue_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function insertQueuedIssue(item: Pick<QueuedIssue, 'id' | 'projectId' | 'body' | 'photoUris'>) {
  const now = new Date().toISOString();
  db.runSync(
    `INSERT INTO queued_issues (id, project_id, body_json, photo_uris_json, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?)`,
    [item.id, item.projectId, JSON.stringify(item.body), JSON.stringify(item.photoUris), 'pending', now, now],
  );
}

export function listQueuedIssues(status?: QueueStatus): QueuedIssue[] {
  const rows = status
    ? db.getAllSync(`SELECT * FROM queued_issues WHERE status = ? ORDER BY created_at`, [status])
    : db.getAllSync(`SELECT * FROM queued_issues ORDER BY created_at DESC`);
  return rows.map(rowToQueuedIssue);
}

export function updateQueuedIssue(
  id: string,
  patch: { status?: QueueStatus; lastError?: string | null; remoteIssueId?: string; photosUploaded?: number; incrementAttempts?: boolean },
) {
  const now = new Date().toISOString();
  db.runSync(
    `UPDATE queued_issues SET
       status = COALESCE(?, status),
       last_error = ?,
       remote_issue_id = COALESCE(?, remote_issue_id),
       photos_uploaded = COALESCE(?, photos_uploaded),
       attempts = attempts + ?,
       updated_at = ?
     WHERE id = ?`,
    [patch.status ?? null, patch.lastError ?? null, patch.remoteIssueId ?? null, patch.photosUploaded ?? null, patch.incrementAttempts ? 1 : 0, now, id],
  );
}

export function deleteQueuedIssue(id: string) {
  db.runSync(`DELETE FROM queued_issues WHERE id = ?`, [id]);
}
