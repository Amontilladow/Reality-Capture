import { IfcParserService } from './ifc-parser.service';

// The parser indexes property, type and material relationships itself, for speed. web-ifc's own (slow) helpers are
// the reference: both must give the same data for the same file, in IFC4 and IFC2X3.
function file(schema: string): string {
  const ifc4 = schema === 'IFC4';
  const predefined = ifc4 ? ',.STANDARD.' : '';
  const formula = ifc4 ? ',$' : '';
  const materialExtras = ifc4 ? ',$,$' : '';
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');",
    "FILE_NAME('relations.ifc','2026-12-21T00:00:00',(''),(''),'','','');",
    `FILE_SCHEMA(('${schema}'));`,
    'ENDSEC;',
    'DATA;',
    "#1=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'P',$,$,$,$,$,$);",
    `#30=IFCWALL('7YvctVUKr0kugbFTf53O9L',$,'W1',$,$,$,$,$${predefined});`,
    `#31=IFCWALL('8YvctVUKr0kugbFTf53O9L',$,'W2',$,$,$,$,$${predefined});`,
    "#40=IFCPROPERTYSINGLEVALUE('FireRating',$,IFCLABEL('60'),$);",
    "#41=IFCPROPERTYSET('1YvctVUKr0kugbFTf53O9L',$,'Pset_Instance',$,(#40));",
    "#42=IFCRELDEFINESBYPROPERTIES('2YvctVUKr0kugbFTf53O9L',$,$,$,(#30,#31),#41);",
    `#43=IFCQUANTITYLENGTH('Length',$,$,4000.${formula});`,
    "#44=IFCELEMENTQUANTITY('3YvctVUKr0kugbFTf53O9L',$,'Qto',$,$,(#43));",
    "#45=IFCRELDEFINESBYPROPERTIES('4YvctVUKr0kugbFTf53O9L',$,$,$,(#30),#44);",
    "#50=IFCPROPERTYSINGLEVALUE('Reference',$,IFCLABEL('T1'),$);",
    "#51=IFCPROPERTYSET('5YvctVUKr0kugbFTf53O9L',$,'Pset_Type',$,(#50));",
    "#52=IFCWALLTYPE('6YvctVUKr0kugbFTf53O9L',$,'Type A',$,$,(#51),$,$,$,.STANDARD.);",
    "#53=IFCRELDEFINESBYTYPE('9YvctVUKr0kugbFTf53O9L',$,$,$,(#30),#52);",
    `#60=IFCMATERIAL('Concrete'${materialExtras});`,
    "#61=IFCRELASSOCIATESMATERIAL('AYvctVUKr0kugbFTf53O9L',$,$,$,(#30,#31),#60);",
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n');
}

type Index = Record<'propertySets' | 'types' | 'materials', Map<number, number[]>>;

describe.each(['IFC4', 'IFC2X3'])('indexed element relations (%s)', (schema) => {
  it('matches web-ifc for property sets, types and materials', async () => {
    const parser = new IfcParserService();
    const { api, modelId } = await parser.openModel(new TextEncoder().encode(file(schema)));
    const ids = (lines: Array<{ expressID: number }>) => lines.map((l) => l.expressID);
    const index = (parser as unknown as { elementRelations: (a: typeof api, m: number) => Index }).elementRelations(api, modelId);

    for (const expressId of [30, 31]) {
      expect(index.propertySets.get(expressId) ?? []).toEqual(ids(await api.properties.getPropertySets(modelId, expressId)));
      expect(index.types.get(expressId) ?? []).toEqual(ids(await api.properties.getTypeProperties(modelId, expressId)));
      expect(index.materials.get(expressId) ?? []).toEqual(ids(await api.properties.getMaterialsProperties(modelId, expressId)));
    }

    const skeleton = { expressId: 30, guid: 'g', ifcType: 'IFCWALL', parentElementGuid: null };
    const wall = await parser.extractElement(api, modelId, skeleton, new Map());
    expect(wall.element.properties).toMatchObject({ 'Pset_Instance.FireRating': '60', 'Pset_Type.Reference': 'T1', __typePsets: ['Pset_Type'] });
    expect(wall.quantities.map((q) => [q.name, q.value])).toEqual([['Length', 4000]]);
    expect(wall.materials.map((m) => m.name)).toEqual(['Concrete']);
    parser.closeModel(api, modelId);
  });
});
