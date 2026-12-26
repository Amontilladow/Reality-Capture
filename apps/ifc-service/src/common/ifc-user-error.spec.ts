import { classifyIfcError, ifcUserMessage, skippedElementWarning, noViewWarning } from './ifc-user-error';

const step = Buffer.from('ISO-10303-21;\nHEADER;');

describe('IFC import error messages', () => {
  it('never passes internal JavaScript errors to the user', () => {
    const message = ifcUserMessage(new TypeError('v[7]?.map is not a function'), 'extracting_hierarchy', step);
    expect(message).toMatch(/missing or invalid data/);
    expect(message).not.toMatch(/map|function|v\[7\]/);
  });

  it.each([
    [new Error('anything'), 'extracting_hierarchy', Buffer.from('not an ifc'), 'not_ifc'],
    [new Error('web-ifc rejected the file'), 'parsing', step, 'not_ifc'],
    [new Error('memory access out of bounds'), 'parsing', step, 'too_large'],
    [new Error('NoSuchKey'), 'downloading', undefined, 'storage'],
    [Object.assign(new Error('duplicate key'), { name: 'PostgresError' }), 'finalizing', step, 'database'],
    [new Error('something else'), 'finalizing', step, 'unknown'],
  ])('keeps the reason (%#)', (error, stage, source, kind) => {
    expect(classifyIfcError(error, stage, source)).toBe(kind);
  });
});

describe('import warnings', () => {
  it('says which element is missing without the technical text', () => {
    const text = skippedElementWarning('IFCWALL', '2abc', new TypeError('v[7]?.map is not a function'));
    expect(text).toContain('IFCWALL with GlobalId 2abc');
    expect(text).not.toContain('map');
  });

  it('tells a failed 3D view from a storage fault, and says what was imported', () => {
    expect(noViewWarning(new Error('boom'), 'generating_fragments')).toContain('could not be built from the model geometry');
    const stored = noViewWarning(new Error('NoSuchBucket'), 'uploading_fragments');
    expect(stored).toContain('could not be saved to storage');
    expect(stored).toContain('Elements and properties were imported');
    expect(stored).not.toContain('NoSuchBucket');
  });
});
