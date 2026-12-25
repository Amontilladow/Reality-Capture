import { classifyIfcError, ifcUserMessage } from './ifc-user-error';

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
