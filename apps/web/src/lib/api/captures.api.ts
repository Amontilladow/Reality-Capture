import type {
  CameraLocation, Capture, CaptureOrigin, CaptureType, ProjectPhase, Hotspot, PaginationQuery,
  UploadUrlRequest, UploadUrlResponse, RegisterCaptureDto,
} from '@engineeringos/types';
import { apiGet, apiGetWithMeta, apiPost, apiPatch, apiDelete, type MessageResponse } from './client';
import { asPercent, contentTypeOf, putToStorage } from './storage-upload';

export function listCaptures(
  projectId: string,
  query?: PaginationQuery & {
    locationId?: string; levelId?: string; buildingId?: string;
    phase?: string; captureType?: string; status?: string;
    origin?: CaptureOrigin; unassigned?: 'true'; dateFrom?: string; dateTo?: string; search?: string;
  },
) {
  return apiGetWithMeta<Capture[]>(`/projects/${projectId}/captures`, { params: query });
}

export function listCameraLocations(projectId: string) {
  return apiGet<CameraLocation[]>(`/projects/${projectId}/captures/locations`);
}

export function getCapture(projectId: string, captureId: string) {
  return apiGet<Capture>(`/projects/${projectId}/captures/${captureId}`);
}

export function getUploadUrl(projectId: string, payload: UploadUrlRequest) {
  return apiPost<UploadUrlResponse>(`/projects/${projectId}/captures/upload-url`, payload);
}

export function registerCapture(projectId: string, payload: RegisterCaptureDto) {
  return apiPost<Capture>(`/projects/${projectId}/captures`, payload);
}

export function updateCapture(projectId: string, captureId: string, payload: Partial<RegisterCaptureDto>) {
  return apiPatch<Capture>(`/projects/${projectId}/captures/${captureId}`, payload);
}

export function deleteCapture(projectId: string, captureId: string) {
  return apiDelete<MessageResponse>(`/projects/${projectId}/captures/${captureId}`);
}

export function bulkDeleteCaptures(projectId: string, captureIds: string[]) {
  return apiPost<{ deleted: number; failed: number }>(`/projects/${projectId}/captures/bulk-delete`, { ids: captureIds });
}

export function getViewerData(projectId: string, locationId: string) {
  return apiGet<Capture[]>(`/projects/${projectId}/captures/viewer/${locationId}`);
}

export function createHotspot(
  projectId: string,
  captureId: string,
  payload: Partial<Hotspot> & { yawDeg: number; pitchDeg: number },
) {
  return apiPost<Hotspot>(`/projects/${projectId}/captures/${captureId}/hotspots`, payload);
}

export function updateHotspot(projectId: string, captureId: string, hotspotId: string, payload: Partial<Hotspot>) {
  return apiPatch<Hotspot>(`/projects/${projectId}/captures/${captureId}/hotspots/${hotspotId}`, payload);
}

export function deleteHotspot(projectId: string, captureId: string, hotspotId: string) {
  return apiDelete<MessageResponse>(`/projects/${projectId}/captures/${captureId}/hotspots/${hotspotId}`);
}

/**
 * Full direct-to-S3 upload flow:
 * 1. Ask the API for a presigned PUT URL
 * 2. PUT the raw file bytes straight to storage (never through our API server)
 * 3. Register the capture record with the storage key returned in step 1
 */
export async function uploadCapture(
  projectId: string,
  file: File,
  meta: {
    captureType: CaptureType;
    locationId?: string;
    phase?: ProjectPhase;
    title?: string;
    description?: string;
    capturedAt?: string;
    origin?: CaptureOrigin;
  },
  onProgress?: (pct: number) => void,
): Promise<Capture> {
  const uploadUrlRes = await getUploadUrl(projectId, {
    filename: file.name,
    mimeType: contentTypeOf(file),
    sizeBytes: file.size,
    captureType: meta.captureType,
    locationId: meta.locationId,
  });

  await putToStorage(uploadUrlRes.uploadUrl, file, { onProgress: asPercent(onProgress) });

  return registerCapture(projectId, {
    storageKey: uploadUrlRes.storageKey,
    originalSizeBytes: file.size,
    originalMimeType: contentTypeOf(file),
    captureType: meta.captureType,
    capturedAt: meta.capturedAt ?? new Date().toISOString(),
    locationId: meta.locationId,
    phase: meta.phase,
    title: meta.title,
    description: meta.description,
    origin: meta.origin,
  });
}
