import { readFileSync } from 'fs';
import { join } from 'path';
import { IfcParserService } from './ifc-parser.service';

// Runs the real web-ifc parser on a tiny hand-written IFC4 model:
// project > site > building "Villa 12" > storey "Level 01" (3000 mm) with a
// wall and a slab contained in the storey.
describe('IfcParserService on a minimal IFC4 model', () => {
  const parser = new IfcParserService();
  const bytes = new Uint8Array(readFileSync(join(__dirname, '__fixtures__', 'minimal-wall.ifc')));

  async function open() {
    const opened = await parser.openModel(bytes);
    return { ...opened, close: () => parser.closeModel(opened.api, opened.modelId) };
  }

  it('opens the file and reads its schema', async () => {
    const { schema, close } = await open();
    expect(schema).toBe('IFC4');
    close();
  });

  it('refuses bytes that are not IFC with a readable error', async () => {
    await expect(parser.openModel(new TextEncoder().encode('not an ifc file'))).rejects.toThrow(/IFC|STEP/);
  });

  it('builds the spatial tree with names, the storey elevation and parent links', async () => {
    const { api, modelId, close } = await open();
    const walk = await parser.walkHierarchy(api, modelId);
    close();

    expect(walk.spatialNodes.map((n) => [n.ifcType, n.name])).toEqual([
      ['IFCSITE', 'Site'],
      ['IFCBUILDING', 'Villa 12'],
      ['IFCBUILDINGSTOREY', 'Level 01'],
    ]);
    const [site, building, storey] = walk.spatialNodes;
    expect(site.parentGuid).toBeUndefined();
    expect(building.parentGuid).toBe(site.ifcGuid);
    expect(storey.parentGuid).toBe(building.ifcGuid);
    expect(storey.elevation).toBe(3000);
  });

  it('lists the wall and slab as elements contained in the storey', async () => {
    const { api, modelId, close } = await open();
    const walk = await parser.walkHierarchy(api, modelId);
    close();

    const storeyGuid = walk.spatialNodes[2].ifcGuid;
    expect(walk.elementSkeletons.map((e) => [e.ifcType, e.guid])).toEqual([
      ['IFCWALL', '7YvctVUKr0kugbFTf53O9L'],
      ['IFCSLAB', '8YvctVUKr0kugbFTf53O9L'],
    ]);
    expect(walk.containedInStructureRelationships).toEqual([
      { relationshipType: 'contained_in_structure', relatingGuid: storeyGuid, relatedGuid: '7YvctVUKr0kugbFTf53O9L' },
      { relationshipType: 'contained_in_structure', relatingGuid: storeyGuid, relatedGuid: '8YvctVUKr0kugbFTf53O9L' },
    ]);
    expect(walk.aggregatesRelationships).toEqual([]);
  });

  it('extracts an element with its name and its storey', async () => {
    const { api, modelId, close } = await open();
    const walk = await parser.walkHierarchy(api, modelId);
    const wall = walk.elementSkeletons[0];
    const { element } = await parser.extractElement(api, modelId, wall, walk.spatialNodeGuidByElement);
    close();

    expect(element.ifcGuid).toBe('7YvctVUKr0kugbFTf53O9L');
    expect(element.ifcType).toBe('IFCWALL');
    expect(element.ifcName).toBe('Wall W-01');
    expect(element.spatialNodeGuid).toBe(walk.spatialNodes[2].ifcGuid);
  });
});
