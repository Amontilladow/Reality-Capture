import type { ProjectPhase } from './project.types';

export type CaptureType = 'photo_360' | 'photo_standard' | 'video';
export type CaptureStatus = 'uploading' | 'processing' | 'ready' | 'failed';
/** 'site' is the Reality Capture library. Evidence photos belong to their issue or QA/QC record until added to it. */
export type CaptureOrigin = 'site' | 'issue_evidence' | 'qaqc_evidence';

export interface Capture {
  id: string;
  companyId: string;
  projectId: string;
  locationId?: string;
  capturedBy: string;
  origin?: CaptureOrigin;
  buildingId?: string;
  levelId?: string;
  capturedByName?: string;
  captureType: CaptureType;
  phase?: ProjectPhase;
  title?: string;
  description?: string;
  tags: string[];
  capturedAt: string;
  uploadedAt: string;
  gpsLat?: number;
  gpsLng?: number;
  gpsAccuracyM?: number;
  compassHeadingDeg?: number;
  /** Where the centre of a 360° photo faces, clockwise from the top of the floor plan. Set by a person. */
  planHeadingDeg?: number | null;
  originalKey: string;
  originalSizeBytes: number;
  originalMimeType: string;
  originalWidthPx?: number;
  originalHeightPx?: number;
  status: CaptureStatus;
  processingError?: string;
  processedAt?: string;
  aiTags: string[];
  aiDescription?: string;
  aiDetectedIssues?: AiDetectedIssue[];
  createdAt: string;
  updatedAt: string;
  // Joined
  renditions?: CaptureRendition[];
  hotspots?: Hotspot[];
  thumbnailUrl?: string;    // convenience: resolved URL for the thumbnail_sm rendition
  previewUrl?: string;      // convenience: resolved URL for the preview rendition
  locationName?: string;
  levelName?: string;
  buildingName?: string;
}

export interface AiDetectedIssue {
  type: 'structural' | 'safety' | 'quality' | 'progress';
  description: string;
  confidence: number; // 0-1
  boundingBox?: { x: number; y: number; w: number; h: number }; // normalized 0-1
}

export interface CaptureRendition {
  id: string;
  captureId: string;
  companyId: string;
  renditionType: 'thumbnail_sm' | 'thumbnail_lg' | 'preview' | 'optimized';
  storageKey: string;
  widthPx?: number;
  heightPx?: number;
  sizeBytes: number;
  url?: string; // resolved presigned URL
  createdAt: string;
}

export interface Hotspot {
  id: string;
  sourceCaptureId: string;
  targetCaptureId?: string;
  companyId: string;
  hotspotType: 'navigation' | 'info' | 'annotation' | 'issue';
  label?: string;
  content?: string;
  yawDeg: number;
  pitchDeg: number;
  iconName?: string;
  color?: string;
  createdBy: string;
  createdAt: string;
}

// Upload flow: client requests a presigned URL, uploads directly to S3,
// then calls the register endpoint to create the capture record
/** A place a capture can be assigned to: a room on a level, or a camera pin on a floor plan. */
export interface CameraLocation {
  id: string;
  name: string | null;
  buildingId: string | null;
  buildingName: string | null;
  levelId: string | null;
  levelName: string | null;
  drawingId: string | null;
  drawingTitle: string | null;
  pageNumber: number | null;
  posXNorm: number | null;
  posYNorm: number | null;
  elementId: string | null;
  captureCount: number;
  cameraHeightM?: number | null;
  /** Floor point placed directly in a model (viewer metres, held against the model's first upload). */
  modelId?: string | null;
  modelX?: number | null;
  modelY?: number | null;
  modelZ?: number | null;
  surveyE?: number | null;
  surveyN?: number | null;
  surveyZ?: number | null;
}

export interface UploadUrlRequest {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  captureType: CaptureType;
  locationId?: string;
}

export interface UploadUrlResponse {
  uploadUrl: string;         // presigned S3 PUT URL
  storageKey: string;        // key to pass back in register
  expiresIn: number;         // seconds
}

export interface RegisterCaptureDto {
  storageKey: string;
  originalSizeBytes: number;
  originalMimeType: string;
  captureType: CaptureType;
  capturedAt: string;
  locationId?: string;
  phase?: ProjectPhase;
  title?: string;
  description?: string;
  tags?: string[];
  gpsLat?: number;
  gpsLng?: number;
  gpsAccuracyM?: number;
  compassHeadingDeg?: number;
  origin?: CaptureOrigin;
}

// Mobile offline-queue batch sync (POST /captures/sync?projectId=...);
// mirrors RegisterCaptureDto's fields plus idempotencyKey, the client-
// generated UUID the server uses to recognize a retried item instead of
// creating a duplicate capture. See captures.service.ts's syncFromMobile().
export interface SyncCaptureItem {
  idempotencyKey: string;
  storageKey: string;
  originalSizeBytes: number;
  originalMimeType: string;
  captureType: CaptureType;
  capturedAt: string;
  locationId?: string;
  phase?: ProjectPhase;
  title?: string;
  description?: string;
  gpsLat?: number;
  gpsLng?: number;
  gpsAccuracyM?: number;
  compassHeadingDeg?: number;
}

export interface SyncCapturesRequest {
  captures: SyncCaptureItem[];
}

export interface SyncCaptureResult {
  idempotencyKey: string;
  captureId: string | null;
  status: 'created' | 'already_processed' | 'failed';
  error?: string;
}

export interface SyncCapturesResponse {
  results: SyncCaptureResult[];
  summary: { total: number; created: number; failed: number; skipped: number };
}
