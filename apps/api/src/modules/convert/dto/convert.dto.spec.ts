import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GetConvertUploadUrlDto, RunConversionDto } from './convert.dto';

const errorsFor = async (cls: new () => object, input: object) =>
  (await validate(plainToInstance(cls, input))).map((e) => e.property).sort();

describe('convert DTOs', () => {
  it('GetConvertUploadUrlDto takes a filename and an optional positive integer size', async () => {
    expect(await errorsFor(GetConvertUploadUrlDto, { filename: 'a.pdf' })).toEqual([]);
    expect(await errorsFor(GetConvertUploadUrlDto, { filename: 'a.pdf', declaredSizeBytes: 10 })).toEqual([]);
    expect(await errorsFor(GetConvertUploadUrlDto, { filename: '', declaredSizeBytes: 0 })).toEqual(['declaredSizeBytes', 'filename']);
    expect(await errorsFor(GetConvertUploadUrlDto, { filename: 'x'.repeat(256), declaredSizeBytes: 1.5 })).toEqual(['declaredSizeBytes', 'filename']);
  });

  it('RunConversionDto only accepts short lower-case target ids', async () => {
    const base = { storageKey: 'c1/convert/u1/x', filename: 'a.pdf' };
    expect(await errorsFor(RunConversionDto, { ...base, target: 'png' })).toEqual([]);
    expect(await errorsFor(RunConversionDto, { ...base, target: 'dwg_2018' })).toEqual([]);
    expect(await errorsFor(RunConversionDto, { ...base, target: 'PNG' })).toEqual(['target']);
    expect(await errorsFor(RunConversionDto, { ...base, target: '../etc' })).toEqual(['target']);
    expect(await errorsFor(RunConversionDto, { ...base, target: 'a'.repeat(25) })).toEqual(['target']);
    expect(await errorsFor(RunConversionDto, { target: 'png' })).toEqual(['filename', 'storageKey']);
  });
});
