import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RunPdfForgeDto } from './pdf-forge.dto';

const errorsFor = async (input: object) => (await validate(plainToInstance(RunPdfForgeDto, input))).map((e) => e.property).sort();
const input = { storageKey: 'c1/tool-pdf/u1/x.pdf', filename: 'a.pdf' };

describe('RunPdfForgeDto', () => {
  it('takes a known tool, its settings and at least one file', async () => {
    expect(await errorsFor({ op: 'rotate', options: { degrees: 90 }, inputs: [input] })).toEqual([]);
    expect(await errorsFor({ op: 'merge', inputs: [input, input] })).toEqual([]);
  });

  it('refuses unknown tools, settings that are not an object, and runs with no file or too many', async () => {
    expect(await errorsFor({ op: 'ocr', inputs: [input] })).toEqual(['op']);
    expect(await errorsFor({ op: 'rotate', options: 'x', inputs: [input] })).toEqual(['options']);
    expect(await errorsFor({ op: 'rotate', inputs: [] })).toEqual(['inputs']);
    expect(await errorsFor({ op: 'merge', inputs: Array.from({ length: 22 }, () => input) })).toEqual(['inputs']);
    expect(await errorsFor({ op: 'rotate', inputs: [{ filename: 'a.pdf' }] })).toEqual(['inputs']);
  });
});
