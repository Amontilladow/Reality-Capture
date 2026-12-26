export type BimModelStatus = 'pending' | 'processing' | 'ready' | 'failed';

/** One row of GET /projects/:id/bim/models (bim_models plus the uploader's name). */
export interface BimModel {
  buildingId?: string | null;
  levelId?: string | null;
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
  /** The IFC file name: the uploaded name, or "<name> (vN).ifc" for an edited version. */
  originalFilename?: string | null;
  /** Edited versions: the version this one was edited from (null for an upload). */
  parentModelId?: string | null;
  /** Edited versions: the first upload of the chain. */
  rootModelId?: string | null;
  editNote?: string | null;
  /** What the IFC service applied or skipped (see IfcEditReport). */
  editReport?: import('./ifc-processing.types').IfcEditReport | null;
  editedBy?: string | null;
  /** Whether a 3D view exists to open. Set by the API on model responses. */
  viewable?: boolean;
  /** What the last import could not do, in words for the user. */
  warnings?: string[] | null;
  elementsSkipped?: number | null;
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
