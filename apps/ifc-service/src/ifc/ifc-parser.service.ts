import { Injectable, Logger } from '@nestjs/common';
import * as WebIFC from 'web-ifc';
import { unwrapIfcValue, unwrapIfcRef, unwrapIfcRefList, extractQuantityValue, projectUnitLabels } from './ifc-value.util';
import type {
  IfcSpatialNodeInput,
  IfcElementInput,
  IfcQuantityInput,
  IfcMaterialInput,
  IfcElementMaterialInput,
  IfcClassificationInput,
  IfcRelationshipInput,
} from '@engineeringos/types';
import { errorMessage } from '../common/error-message';

const SPATIAL_TYPES = new Set(['IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCSPACE']);

export interface WalkResult {
  spatialNodes: IfcSpatialNodeInput[];
  // GUID -> expressID, needed by every later stage to resolve tree/rel
  // references back to the stable identity we persist.
  guidByExpressId: Map<number, string>;
  // expressID -> nearest ancestor spatial node GUID (site/building/storey/space)
  spatialNodeGuidByElement: Map<number, string>;
  // Leaf (non-spatial) expressIDs to process for properties/materials/quantities,
  // in tree order; NOT materialized further than the ID + type + name +
  // parent, so the batch loop can page through them without holding every
  // element's full property data at once.
  elementSkeletons: Array<{ expressId: number; guid: string; ifcType: string; parentElementGuid: string | null }>;
  aggregatesRelationships: IfcRelationshipInput[];
  containedInStructureRelationships: IfcRelationshipInput[];
}

// Element expressID -> the express ids of its property sets, type objects and materials.
interface ElementRelations {
  propertySets: Map<number, number[]>;
  types: Map<number, number[]>;
  materials: Map<number, number[]>;
}

interface TreeNode {
  expressID: number;
  type: string;
  children: TreeNode[];
}

@Injectable()
export class IfcParserService {
  private readonly logger = new Logger(IfcParserService.name);
  private api: WebIFC.IfcAPI | null = null;
  private initialized = false;

  private async ensureInitialized(): Promise<WebIFC.IfcAPI> {
    if (!this.initialized) {
      this.api = new WebIFC.IfcAPI();
      await this.api.Init();
      this.initialized = true;
    }
    return this.api!;
  }

  // Opens a model from raw bytes. Throws a descriptive error (caller stores
  // it as processing_error) rather than letting web-ifc's -1 sentinel model
  // ID silently propagate into later calls, which is a real failure mode
  // for malformed/non-IFC input.
  async openModel(data: Uint8Array): Promise<{ api: WebIFC.IfcAPI; modelId: number; schema: string }> {
    const api = await this.ensureInitialized();
    let modelId: number;
    try {
      modelId = api.OpenModel(data);
    } catch (error) {
      throw new Error(`web-ifc failed to open the file (${errorMessage(error)}). The file may not be valid STEP/IFC.`);
    }
    if (modelId === -1 || modelId === undefined || modelId === null) {
      throw new Error('web-ifc rejected the file — it is not a well-formed IFC/STEP file.');
    }
    let schema: string;
    try {
      schema = api.GetModelSchema(modelId);
    } catch {
      schema = 'UNKNOWN';
    }
    return { api, modelId, schema };
  }

  closeModel(api: WebIFC.IfcAPI, modelId: number): void {
    try {
      api.CloseModel(modelId);
    } catch (error) {
      this.logger.warn(`Failed to close model ${modelId} cleanly: ${errorMessage(error)}`);
    }
  }

  // Walks IfcProject's spatial structure tree once. This is the single
  // source of truth for hierarchy (Site→Building→Storey→Space→Elements)
  // AND for aggregates/contained-in-structure relationships; both are
  // literally encoded in the same tree, so deriving them from one walk
  // instead of separate raw relationship queries is both simpler and
  // guaranteed consistent with the hierarchy itself.
  async walkHierarchy(api: WebIFC.IfcAPI, modelId: number): Promise<WalkResult> {
    const tree = (await api.properties.getSpatialStructure(modelId, false)) as unknown as TreeNode;

    const spatialNodes: IfcSpatialNodeInput[] = [];
    const guidByExpressId = new Map<number, string>();
    const spatialNodeGuidByElement = new Map<number, string>();
    const elementSkeletons: WalkResult['elementSkeletons'] = [];
    const aggregatesRelationships: IfcRelationshipInput[] = [];
    const containedInStructureRelationships: IfcRelationshipInput[] = [];

    const guidOf = (expressId: number): string => {
      const cached = guidByExpressId.get(expressId);
      if (cached) return cached;
      const line = api.GetLine(modelId, expressId, false) as Record<string, unknown>;
      const guid = (unwrapIfcValue(line.GlobalId) as string) ?? `NO_GUID_${expressId}`;
      guidByExpressId.set(expressId, guid);
      return guid;
    };

    // Recursive walk. IFC spatial trees are shallow (5-6 levels) even for
    // huge buildings, so recursion depth is never a real concern here;
    // it's the per-node WORK (property/quantity extraction) that has to be
    // batched, which happens later, not during this lightweight tree walk.
    const visit = (node: TreeNode, parentSpatialGuid: string | null, parentElementGuid: string | null) => {
      const type = node.type.toUpperCase();
      const guid = guidOf(node.expressID);

      if (type === 'IFCPROJECT') {
        for (const child of node.children ?? []) visit(child, null, null);
        return;
      }

      if (SPATIAL_TYPES.has(type)) {
        let name: string | undefined;
        let elevation: number | undefined;
        try {
          const line = api.GetLine(modelId, node.expressID, false) as Record<string, unknown>;
          name = (unwrapIfcValue(line.Name) as string) ?? undefined;
          elevation = type === 'IFCBUILDINGSTOREY' ? ((unwrapIfcValue(line.Elevation) as number) ?? undefined) : undefined;
        } catch {
          // Non-fatal: the node still gets recorded with just its GUID/type.
        }
        spatialNodes.push({
          ifcGuid: guid,
          ifcType: type as IfcSpatialNodeInput['ifcType'],
          name,
          elevation,
          parentGuid: parentSpatialGuid ?? undefined,
        });
        for (const child of node.children ?? []) visit(child, guid, null);
        return;
      }

      // Anything else is an element (walls, doors, roofs, MEP, and any
      // nested element like slabs aggregated under a roof).
      elementSkeletons.push({ expressId: node.expressID, guid, ifcType: type, parentElementGuid });
      if (parentSpatialGuid) {
        spatialNodeGuidByElement.set(node.expressID, parentSpatialGuid);
        containedInStructureRelationships.push({
          relationshipType: 'contained_in_structure',
          relatingGuid: parentSpatialGuid,
          relatedGuid: guid,
        });
      }
      if (parentElementGuid) {
        aggregatesRelationships.push({
          relationshipType: 'aggregates',
          relatingGuid: parentElementGuid,
          relatedGuid: guid,
        });
      }
      for (const child of node.children ?? []) visit(child, parentSpatialGuid, guid);
    };

    visit(tree, null, null);

    return { spatialNodes, guidByExpressId, spatialNodeGuidByElement, elementSkeletons, aggregatesRelationships, containedInStructureRelationships };
  }

  // Global (not per-element) queries; both relationship kinds here are
  // typically far fewer rows than the element count, so holding them all
  // in memory at once is bounded and cheap, unlike per-element property
  // data.
  async getVoidsAndFills(api: WebIFC.IfcAPI, modelId: number): Promise<IfcRelationshipInput[]> {
    const results: IfcRelationshipInput[] = [];
    const guidCache = new Map<number, string>();
    const guidOf = (id: number) => {
      const cached = guidCache.get(id);
      if (cached) return cached;
      const line = api.GetLine(modelId, id, false) as Record<string, unknown>;
      const guid = (unwrapIfcValue(line.GlobalId) as string) ?? `NO_GUID_${id}`;
      guidCache.set(id, guid);
      return guid;
    };

    const voidIds = api.GetLineIDsWithType(modelId, WebIFC.IFCRELVOIDSELEMENT);
    for (let i = 0; i < voidIds.size(); i++) {
      const line = api.GetLine(modelId, voidIds.get(i), false) as Record<string, unknown>;
      const relatingId = unwrapIfcRef(line.RelatingBuildingElement);
      const relatedId = unwrapIfcRef(line.RelatedOpeningElement);
      if (relatingId !== null && relatedId !== null) {
        results.push({ relationshipType: 'voids', relatingGuid: guidOf(relatingId), relatedGuid: guidOf(relatedId) });
      }
    }

    const fillIds = api.GetLineIDsWithType(modelId, WebIFC.IFCRELFILLSELEMENT);
    for (let i = 0; i < fillIds.size(); i++) {
      const line = api.GetLine(modelId, fillIds.get(i), false) as Record<string, unknown>;
      const relatingId = unwrapIfcRef(line.RelatingOpeningElement);
      const relatedId = unwrapIfcRef(line.RelatedBuildingElement);
      if (relatingId !== null && relatedId !== null) {
        results.push({ relationshipType: 'fills', relatingGuid: guidOf(relatingId), relatedGuid: guidOf(relatedId) });
      }
    }

    return results;
  }

  async getClassifications(api: WebIFC.IfcAPI, modelId: number, guidByExpressId: Map<number, string>): Promise<IfcClassificationInput[]> {
    const results: IfcClassificationInput[] = [];
    const relIds = api.GetLineIDsWithType(modelId, WebIFC.IFCRELASSOCIATESCLASSIFICATION);

    for (let i = 0; i < relIds.size(); i++) {
      try {
        const rel = api.GetLine(modelId, relIds.get(i), false) as Record<string, unknown>;
        const relatedIds = unwrapIfcRefList(rel.RelatedObjects);
        const classificationRefId = unwrapIfcRef(rel.RelatingClassification);
        if (classificationRefId === null) continue;

        const ref = api.GetLine(modelId, classificationRefId, true) as Record<string, unknown>;
        const code = (unwrapIfcValue(ref.Identification) as string) ?? undefined;
        const name = (unwrapIfcValue(ref.Name) as string) ?? undefined;
        const source = ref.ReferencedSource as Record<string, unknown> | null | undefined;
        const system = (source ? (unwrapIfcValue(source.Name) as string) : undefined) ?? name ?? 'Unclassified';

        for (const elementId of relatedIds) {
          const guid = guidByExpressId.get(elementId);
          if (guid) results.push({ elementGuid: guid, system, code, name });
        }
      } catch (error) {
        this.logger.warn(`Skipping malformed classification relationship: ${errorMessage(error)}`);
      }
    }
    return results;
  }

  private readonly unitsByModel = new WeakMap<WebIFC.IfcAPI, Map<number, Record<string, string>>>();

  private projectUnits(api: WebIFC.IfcAPI, modelId: number): Record<string, string> {
    const models = this.unitsByModel.get(api) ?? new Map<number, Record<string, string>>();
    this.unitsByModel.set(api, models);
    let units = models.get(modelId);
    if (units) return units;
    try {
      const ids = api.GetLineIDsWithType(modelId, WebIFC.IFCUNITASSIGNMENT);
      const assignment = ids.size() ? (api.GetLine(modelId, ids.get(0), false) as Record<string, unknown>) : null;
      const members = unwrapIfcRefList(assignment?.Units).map((id) => api.GetLine(modelId, id, false) as Record<string, unknown>);
      units = projectUnitLabels(members);
    } catch (error) {
      this.logger.warn(`Failed to read the model's units: ${errorMessage(error)}`);
      units = {};
    }
    models.set(modelId, units);
    return units;
  }

  private readonly relationsByModel = new WeakMap<WebIFC.IfcAPI, Map<number, ElementRelations>>();

  // web-ifc's per-element helpers (getPropertySets and the like) search every relationship in the file for each
  // element, so a model with twice the elements took about five times as long. The relationships are read once.
  private elementRelations(api: WebIFC.IfcAPI, modelId: number): ElementRelations {
    const models = this.relationsByModel.get(api) ?? new Map<number, ElementRelations>();
    this.relationsByModel.set(api, models);
    let relations = models.get(modelId);
    if (relations) return relations;

    const index = (relTypes: number[], relating: string): Map<number, number[]> => {
      const byElement = new Map<number, number[]>();
      const relIds: number[] = [];
      for (const type of relTypes) {
        const ids = api.GetLineIDsWithType(modelId, type);
        for (let i = 0; i < ids.size(); i++) relIds.push(ids.get(i));
      }
      for (const relId of relIds.sort((a, b) => a - b)) {
        try {
          const rel = api.GetLine(modelId, relId, false) as Record<string, unknown>;
          const targets = unwrapIfcRefList(rel[relating]);
          const single = unwrapIfcRef(rel[relating]);
          if (targets.length === 0 && single !== null) targets.push(single);
          for (const elementId of unwrapIfcRefList(rel.RelatedObjects)) {
            const list = byElement.get(elementId);
            if (list) list.push(...targets);
            else byElement.set(elementId, [...targets]);
          }
        } catch (error) {
          this.logger.warn(`Failed to read relationship ${relId}: ${errorMessage(error)}`);
        }
      }
      return byElement;
    };

    relations = {
      propertySets: index([WebIFC.IFCRELDEFINESBYPROPERTIES, WebIFC.IFCRELOVERRIDESPROPERTIES], 'RelatingPropertyDefinition'),
      types: index([WebIFC.IFCRELDEFINESBYTYPE], 'RelatingType'),
      materials: index([WebIFC.IFCRELASSOCIATESMATERIAL], 'RelatingMaterial'),
    };
    models.set(modelId, relations);
    return relations;
  }

  // Extracts everything for ONE element: basic attrs, property sets,
  // quantities, and materials. Called per-element inside the batch loop;
  // never accumulated for the whole model at once.
  async extractElement(
    api: WebIFC.IfcAPI,
    modelId: number,
    skeleton: WalkResult['elementSkeletons'][number],
    spatialNodeGuidByElement: Map<number, string>,
  ): Promise<{ element: IfcElementInput; quantities: IfcQuantityInput[]; materials: IfcMaterialInput[]; elementMaterials: IfcElementMaterialInput[] }> {
    const { expressId, guid, ifcType } = skeleton;
    const quantities: IfcQuantityInput[] = [];
    const materials: IfcMaterialInput[] = [];
    const elementMaterials: IfcElementMaterialInput[] = [];
    const properties: Record<string, unknown> = {};

    try {
      const basic = api.GetLine(modelId, expressId, false) as Record<string, unknown>;
      properties.name = unwrapIfcValue(basic.Name);
      properties.description = unwrapIfcValue(basic.Description);
      properties.objectType = unwrapIfcValue(basic.ObjectType);
      if (basic.Tag !== undefined) properties.tag = unwrapIfcValue(basic.Tag);
    } catch (error) {
      this.logger.warn(`Failed to read basic attributes for element ${guid} (${ifcType}): ${errorMessage(error)}`);
    }

    try {
      const psetLike = (this.elementRelations(api, modelId).propertySets.get(expressId) ?? [])
        .map((id) => api.GetLine(modelId, id, true));
      for (const set of psetLike as Array<Record<string, unknown>>) {
        const setName = (unwrapIfcValue(set.Name) as string) ?? 'Unnamed';
        if (Array.isArray(set.Quantities)) {
          for (const q of set.Quantities as Array<Record<string, unknown>>) {
            const { quantityType, value } = extractQuantityValue(q);
            // A quantity with its own Unit overrides the project's; that unit is not read, so none is claimed.
            const unit = quantityType && !q.Unit ? this.projectUnits(api, modelId)[quantityType] : undefined;
            quantities.push({
              elementGuid: guid,
              quantitySet: setName,
              name: (unwrapIfcValue(q.Name) as string) ?? 'Unnamed',
              quantityType: quantityType ?? undefined,
              value: value ?? undefined,
              unit,
            });
          }
        } else if (Array.isArray(set.HasProperties)) {
          for (const p of set.HasProperties as Array<Record<string, unknown>>) {
            const propName = (unwrapIfcValue(p.Name) as string) ?? 'Unnamed';
            properties[`${setName}.${propName}`] = unwrapIfcValue(p.NominalValue);
          }
        }
      }
    } catch (error) {
      this.logger.warn(`Failed to read property/quantity sets for element ${guid} (${ifcType}): ${errorMessage(error)}`);
    }

    // Type properties: web-ifc's getPropertySets() does NOT include the
    // property sets held on the element's type object (IfcTypeObject.
    // HasPropertySets), and exporters such as Revit put much of an
    // element's data there. They are added here (an instance value with the
    // same key wins, as IFC defines), plus two bookkeeping keys the viewer's
    // editor uses: __type (the type object) and __typePsets (which set
    // names come from the type, so edits there can say they affect every
    // element of that type).
    try {
      const types = (this.elementRelations(api, modelId).types.get(expressId) ?? []).map((id) => api.GetLine(modelId, id, true));
      const typePsets: string[] = [];
      for (const t of types as Array<Record<string, unknown>>) {
        if (!properties.__type) {
          properties.__type = {
            guid: unwrapIfcValue(t.GlobalId) as string | null,
            name: (unwrapIfcValue(t.Name) as string | null) ?? null,
          };
        }
        for (const set of (Array.isArray(t.HasPropertySets) ? t.HasPropertySets : []) as Array<Record<string, unknown>>) {
          if (!Array.isArray(set.HasProperties)) continue;
          const setName = (unwrapIfcValue(set.Name) as string) ?? 'Unnamed';
          if (!typePsets.includes(setName)) typePsets.push(setName);
          for (const p of set.HasProperties as Array<Record<string, unknown>>) {
            const key = `${setName}.${(unwrapIfcValue(p.Name) as string) ?? 'Unnamed'}`;
            if (!(key in properties)) properties[key] = unwrapIfcValue(p.NominalValue);
          }
        }
      }
      if (typePsets.length > 0) properties.__typePsets = typePsets;
    } catch (error) {
      this.logger.warn(`Failed to read type properties for element ${guid} (${ifcType}): ${errorMessage(error)}`);
    }

    try {
      const matResults = (this.elementRelations(api, modelId).materials.get(expressId) ?? []).map((id) => api.GetLine(modelId, id, true));
      for (const mat of matResults as Array<Record<string, unknown>>) {
        collectMaterialNames(mat).forEach((name) => {
          materials.push({ name, category: undefined });
          elementMaterials.push({ elementGuid: guid, materialName: name });
        });
      }
    } catch (error) {
      this.logger.warn(`Failed to read materials for element ${guid} (${ifcType}): ${errorMessage(error)}`);
    }

    let bbox: IfcElementInput['bbox'];
    try {
      bbox = this.computeBoundingBox(api, modelId, expressId) ?? undefined;
    } catch (error) {
      this.logger.warn(`Failed to compute bounding box for element ${guid} (${ifcType}): ${errorMessage(error)}`);
    }

    return {
      element: {
        ifcGuid: guid,
        ifcType,
        ifcName: properties.name as string | undefined,
        ifcDescription: properties.description as string | undefined,
        spatialNodeGuid: spatialNodeGuidByElement.get(expressId),
        bbox,
        properties,
      },
      quantities,
      materials,
      elementMaterials,
    };
  }

  // World-space AABB for one element, straight from web-ifc's own tessellated
  // geometry (the same source of truth used to generate the viewer's
  // Fragments file): not re-derived from raw profile/placement math, so it
  // matches whatever actually gets rendered. An element can have several
  // placed geometries (e.g. an assembly); the box covers all of them.
  // Vertex buffers are position(3) + normal(3) interleaved, per web-ifc's
  // documented format. flatTransformation is a column-major 4x4, matching
  // Three.js's Matrix4 element order.
  private computeBoundingBox(api: WebIFC.IfcAPI, modelId: number, expressId: number): IfcElementInput['bbox'] | null {
    const flatMesh = api.GetFlatMesh(modelId, expressId);
    try {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      let found = false;

      for (let i = 0; i < flatMesh.geometries.size(); i++) {
        const placed = flatMesh.geometries.get(i);
        const geometry = api.GetGeometry(modelId, placed.geometryExpressID);
        try {
          const verts = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
          const m = placed.flatTransformation;
          for (let v = 0; v < verts.length; v += 6) {
            const x = verts[v], y = verts[v + 1], z = verts[v + 2];
            const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
            const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
            const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
            if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
            if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
            if (wz < minZ) minZ = wz; if (wz > maxZ) maxZ = wz;
            found = true;
          }
        } finally {
          geometry.delete();
        }
      }

      return found ? { minX, minY, minZ, maxX, maxY, maxZ } : null;
    } finally {
      // FlatMesh's .d.ts declares delete(), but the installed runtime
      // doesn't actually implement it; confirmed directly against this
      // web-ifc version (throws "flatMesh.delete is not a function"),
      // which was silently discarding every successfully-computed bbox by
      // throwing here, after the real work was already done, right before
      // returning. IfcGeometry.delete() above IS real and still needed
      // (it frees the WASM-heap vertex/index buffers); FlatMesh has no
      // such buffer of its own to free.
      const maybeDelete = (flatMesh as unknown as { delete?: () => void }).delete;
      if (typeof maybeDelete === 'function') maybeDelete.call(flatMesh);
    }
  }
}

// IfcRelAssociatesMaterial's RelatingMaterial can be a plain IfcMaterial, an
// IfcMaterialLayerSet(Usage), an IfcMaterialList, or an IfcMaterialProfileSet;
// this defensively pulls names out of whichever shape is present.
function collectMaterialNames(mat: Record<string, unknown>): string[] {
  const names: string[] = [];
  const direct = unwrapIfcValue(mat.Name);
  if (typeof direct === 'string') names.push(direct);

  const forLayerSet = mat.ForLayerSet as Record<string, unknown> | undefined;
  const layers = (forLayerSet?.MaterialLayers ?? mat.MaterialLayers) as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(layers)) {
    for (const layer of layers) {
      const layerMat = layer.Material as Record<string, unknown> | undefined;
      const layerName = layerMat ? unwrapIfcValue(layerMat.Name) : null;
      if (typeof layerName === 'string') names.push(layerName);
    }
  }

  if (Array.isArray(mat.Materials)) {
    for (const m of mat.Materials as Array<Record<string, unknown>>) {
      const n = unwrapIfcValue(m.Name);
      if (typeof n === 'string') names.push(n);
    }
  }

  return [...new Set(names)];
}
