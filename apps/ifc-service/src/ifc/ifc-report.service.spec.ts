import { IfcReportService, type ReportInputs } from './ifc-report.service';

function inputs(overrides: Partial<ReportInputs> = {}): ReportInputs {
  return {
    modelId: 'm1',
    projectId: 'p1',
    projectName: 'Yamm Villas',
    modelName: 'Villa 12 ARC',
    status: 'SUCCESS',
    durationMs: 12_300,
    peakMemoryBytes: 300 * 1024 * 1024,
    elementsProcessed: 42,
    elementsSkipped: 0,
    warnings: [],
    errors: [],
    spatialCounts: { sites: 1, buildings: 2, storeys: 5, spaces: 9 },
    objectCounts: { IFCWALL: 10, IFCSLAB: 30, IFCDOOR: 2 },
    propertiesExtracted: 120,
    materialsExtracted: 7,
    quantitiesExtracted: 55,
    relationshipsExtracted: 33,
    fragmentsGenerated: true,
    fragmentsSizeBytes: 2 * 1024 * 1024,
    ...overrides,
  };
}

describe('IfcReportService.build', () => {
  const service = new IfcReportService();

  it('maps inputs onto the JSON report', () => {
    const { report } = service.build(inputs());
    expect(report).toEqual({
      modelId: 'm1',
      projectId: 'p1',
      modelName: 'Villa 12 ARC',
      status: 'SUCCESS',
      importDurationMs: 12_300,
      peakMemoryBytes: 300 * 1024 * 1024,
      elementsProcessed: 42,
      elementsSkipped: 0,
      warnings: [],
      errors: [],
      hierarchy: { sites: 1, buildings: 2, storeys: 5, spaces: 9 },
      objectCounts: { IFCWALL: 10, IFCSLAB: 30, IFCDOOR: 2 },
      propertiesExtracted: 120,
      materialsExtracted: 7,
      quantitiesExtracted: 55,
      relationshipsExtracted: 33,
      fragmentsGenerated: true,
      fragmentsSizeBytes: 2 * 1024 * 1024,
    });
  });

  it('formats duration in seconds under a minute and memory in MB', () => {
    const { text } = service.build(inputs());
    expect(text).toContain('Project:  Yamm Villas');
    expect(text).toContain('Model:    Villa 12 ARC');
    expect(text).toContain('Import duration:     12.3s');
    expect(text).toContain('Peak memory:          300.0 MB');
    expect(text).toContain('Fragments generated: YES (2.0 MB)');
    expect(text).toContain('Storeys:    5');
    expect(text.trimEnd().endsWith('Status:\nSUCCESS: all elements were imported.')).toBe(true);
  });

  it('formats long durations as minutes and seconds, small memory in KB, project id fallback', () => {
    const { text } = service.build(inputs({ durationMs: 125_000, peakMemoryBytes: 512 * 1024, projectName: undefined, fragmentsGenerated: false }));
    expect(text).toContain('Import duration:     2m 5s');
    expect(text).toContain('Peak memory:          512.0 KB');
    expect(text).toContain('Project:  p1');
    expect(text).toContain('Fragments generated: NO');
  });

  it('sorts object counts descending and shows (none) when empty', () => {
    const { text } = service.build(inputs());
    const slab = text.indexOf('IFCSLAB');
    const wall = text.indexOf('IFCWALL');
    const door = text.indexOf('IFCDOOR');
    expect(slab).toBeLessThan(wall);
    expect(wall).toBeLessThan(door);
    expect(text).toContain(`${'IFCSLAB'.padEnd(20)} 30`);
    expect(service.build(inputs({ objectCounts: {} })).text).toContain('Objects\n-------\n(none)');
  });

  it('lists warnings and errors only when present', () => {
    const clean = service.build(inputs()).text;
    expect(clean).not.toContain('Warnings (these');
    expect(clean).not.toContain('Errors:\n');
    expect(clean).toContain('Warnings:             0');

    const { text, report } = service.build(inputs({ status: 'FAILED', warnings: ['w1', 'w2'], errors: ['boom'] }));
    expect(text).toContain('Warnings:             2');
    expect(text).toContain('Errors:               1');
    expect(text).toContain('Warnings (these did not stop the import):\n  - w1\n  - w2\n\n');
    expect(text).toContain('Errors (the import failed):\n  - boom\n\n');
    expect(text.trimEnd().endsWith('Status:\nFAILED: nothing usable was imported.')).toBe(true);
    expect(report.errors).toEqual(['boom']);
  });

  it('shows 0.0 KB fragments size when generated without a size', () => {
    expect(service.build(inputs({ fragmentsSizeBytes: undefined })).text).toContain('Fragments generated: YES (0.0 KB)');
  });
});
