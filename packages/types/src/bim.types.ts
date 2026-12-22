export type BimModelStatus = 'pending' | 'processing' | 'ready' | 'failed';

/** One row of GET /projects/:id/bim/models (bim_models plus the uploader's name). */
export interface BimModel {
  id: string;
  companyId: string;
  projectId: string;
  name: string;
  format: 'IFC' | 'NWD' | 'RVT';
  ifcSchema?: 'IFC2X3' | 'IFC4' | 'IFC4.3' | null;
  storageKey?: string;
  coordinationOrigin?: { x: number; y: number; z: number; rotation: number } | null;
  status: BimModelStatus;
  processingStage: string | null;
  processingProgress: number;
  processingError: string | null;
  elementCount: number | null;
  version?: number;
  uploadedBy: string;
  uploadedByName?: string;
  createdAt: string;
  updatedAt: string;
}

/** GET /projects/:id/bim/models/:modelId/status and POST .../reprocess. */
export interface BimModelProgress {
  id: string;
  status: BimModelStatus;
  processingStage: string | null;
  processingProgress: number;
  processingError: string | null;
  elementCount: number | null;
  parsedAt: string | null;
}

export interface BimElement {
  id: string;
  companyId: string;
  modelId: string;
  projectId: string;
  levelId?: string;
  ifcGuid: string;
  ifcType: string;
  ifcName?: string;
  ifcDescription?: string;
  omniclassCode?: string;
  uniclassCode?: string;
  uniformatCode?: string;
  csiMasterformat?: string;
  bbox?: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number };
  properties: Record<string, unknown>;
  constructionStatus?: 'not_started' | 'in_progress' | 'complete' | 'defective';
  installedAt?: string;
  createdAt: string;
  updatedAt: string;
  openIssueCount?: number;
}

export interface CaptureElementLink {
  id: string;
  captureId: string;
  elementId: string;
  companyId: string;
  linkType: 'documents' | 'inspects' | 'issues';
  linkedBy: string;
  createdAt: string;
}
