// ── IFC processing job contract ─────────────────────────────────────────────
// Shared between apps/api (producer) and apps/ifc-service (consumer) so both
// sides stay in sync on the queue name and payload/progress shapes without
// either app importing the other's code.

export const IFC_PROCESSING_QUEUE = 'ifc-processing';
export const IFC_PARSE_JOB_NAME = 'parse-ifc';

export interface IfcParseJobData {
  modelId: string;
  companyId: string;
  projectId: string;
  storageKey: string;
}

export type IfcProcessingStage =
  | 'downloading'
  | 'parsing'
  | 'extracting_hierarchy'
  | 'extracting_properties'
  | 'extracting_quantities'
  | 'extracting_materials'
  | 'extracting_classifications'
  | 'extracting_relationships'
  | 'generating_fragments'
  | 'uploading_fragments'
  | 'finalizing';

// Canonical stage order. The processor executes these in order and skips
// any stage already marked complete in bim_models.stage_completion when
// resuming a retried job. See migration 004_ifc_resumability.sql for the
// full resumability contract.
export const IFC_PROCESSING_STAGES: IfcProcessingStage[] = [
  'downloading',
  'parsing',
  'extracting_hierarchy',
  'extracting_properties',
  'extracting_quantities',
  'extracting_materials',
  'extracting_classifications',
  'extracting_relationships',
  'generating_fragments',
  'uploading_fragments',
  'finalizing',
];

export interface IfcImportReport {
  modelId: string;
  projectId: string;
  modelName: string;
  status: 'SUCCESS' | 'FAILED' | 'PARTIAL';
  importDurationMs: number;
  peakMemoryBytes: number;
  elementsProcessed: number;
  elementsSkipped: number;
  warnings: string[];
  errors: string[];
  hierarchy: { sites: number; buildings: number; storeys: number; spaces: number };
  objectCounts: Record<string, number>;
  propertiesExtracted: number;
  materialsExtracted: number;
  quantitiesExtracted: number;
  relationshipsExtracted: number;
  fragmentsGenerated: boolean;
  fragmentsSizeBytes?: number;
}

export interface IfcSpatialNodeInput {
  ifcGuid: string;
  ifcType: 'IFCPROJECT' | 'IFCSITE' | 'IFCBUILDING' | 'IFCBUILDINGSTOREY' | 'IFCSPACE';
  name?: string;
  elevation?: number;
  parentGuid?: string;
}

export interface IfcQuantityInput {
  elementGuid: string;
  quantitySet?: string;
  name: string;
  quantityType?: string;
  value?: number;
  unit?: string;
}

export interface IfcMaterialInput {
  name: string;
  category?: string;
}

export interface IfcElementMaterialInput {
  elementGuid: string;
  materialName: string;
}

export interface IfcClassificationInput {
  elementGuid: string;
  system: string;
  code?: string;
  name?: string;
}

export interface IfcRelationshipInput {
  relationshipType: 'aggregates' | 'contained_in_structure' | 'voids' | 'fills';
  relatingGuid: string;
  relatedGuid: string;
}

export interface IfcElementInput {
  ifcGuid: string;
  ifcType: string;
  ifcName?: string;
  ifcDescription?: string;
  spatialNodeGuid?: string;
  omniclassCode?: string;
  uniclassCode?: string;
  uniformatCode?: string;
  csiMasterformat?: string;
  bbox?: { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number };
  properties: Record<string, unknown>;
}

// ── IFC editing (new version from an edit set) ──────────────────────────────
// Edits are applied by apps/ifc-service to the parent model's ORIGINAL IFC
// file as a text-level patch: every line the edit set doesn't touch is
// copied byte-for-byte, so nothing the user didn't change is re-encoded or
// lost. The result is written as a NEW bim_models row (a new version); the
// parent file is never overwritten. The new version is then parsed by the
// normal parse-ifc job.
export const IFC_EDIT_JOB_NAME = 'edit-ifc';

/** Element attributes that can be edited directly on an IfcObject. */
export type IfcEditableAttribute = 'Name' | 'Description' | 'ObjectType' | 'Tag';

/** How a new or changed property value is written to IFC. 'auto' keeps the existing value's IFC type. */
export type IfcEditValueType = 'auto' | 'text' | 'real' | 'integer' | 'boolean';

export type IfcEditOperation =
  | { op: 'setAttribute'; guid: string; attribute: IfcEditableAttribute; value: string | null }
  /**
   * Change or add a single-value property. `key` is the flattened
   * "Pset.Property" key the viewer shows (resolved against the file); for a
   * brand-new property send `pset` + `name` instead.
   */
  | { op: 'setProperty'; guid: string; key?: string; pset?: string; name?: string; value: string | number | boolean | null; valueType?: IfcEditValueType }
  | { op: 'deleteProperty'; guid: string; key?: string; pset?: string; name?: string }
  | { op: 'deleteElement'; guid: string }
  /** Move by a delta in metres along the model's own X (east), Y (north), Z (up) axes. */
  | { op: 'move'; guid: string; dx: number; dy: number; dz: number }
  /** Reassign the element to another type object (IfcRelDefinesByType). The element's own shape is unchanged. */
  | { op: 'setType'; guid: string; typeGuid: string };

export interface IfcEditJobData {
  /** The NEW model version row that receives the edited file. */
  modelId: string;
  parentModelId: string;
  companyId: string;
  projectId: string;
  sourceStorageKey: string;
  targetStorageKey: string;
  edits: IfcEditOperation[];
}

export interface IfcEditOutcome {
  index: number;
  op: IfcEditOperation['op'];
  guid: string;
  applied: boolean;
  /** Plain-language note: what was changed, or why it was skipped. */
  message: string;
}

export interface IfcEditReport {
  applied: number;
  skipped: number;
  outcomes: IfcEditOutcome[];
  sourceSizeBytes: number;
  outputSizeBytes: number;
  entitiesChanged: number;
  entitiesAdded: number;
  entitiesRemoved: number;
  durationMs: number;
}

// Shown when a job ended without the processor recording why (worker killed,
// queue lost). Used by both apps/api and apps/ifc-service.
export const IFC_PROCESSING_STOPPED_MESSAGE =
  'Processing stopped before it finished, most likely because the server ran out of memory on this model. ' +
  'Your file is safe. You can retry; if it fails again, split the model (for example by discipline or level) and upload the parts.';

// Written to bim_models.job_id when someone deletes a model that is still being imported. The import holds a lock on
// the model's row for as long as a stage runs (many minutes on a big file), so the delete has to ask it to stop.
export const IFC_JOB_ID_STOP_FOR_DELETE = 'stop-for-delete';
// Shown only if the model is still there afterwards.
export const IFC_STOPPED_FOR_DELETE_MESSAGE =
  'Processing was stopped because this model was being deleted. Delete it again, or retry to import it.';
