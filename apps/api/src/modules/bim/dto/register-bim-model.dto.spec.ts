import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterBimModelDto } from './register-bim-model.dto';

const errorsFor = async (input: object) => (await validate(plainToInstance(RegisterBimModelDto, input))).map((e) => e.property).sort();
const base = { name: 'Tower A - Structure', storageKey: 'c1/bim/p1/model.ifc' };

describe('RegisterBimModelDto', () => {
  it('accepts the minimal registration and every known format', async () => {
    expect(await errorsFor(base)).toEqual([]);
    for (const format of ['IFC', 'NWD', 'RVT']) expect(await errorsFor({ ...base, format, ifcSchema: 'IFC4', originalFilename: 'model.ifc' })).toEqual([]);
  });

  it('rejects an unknown or lower-case format', async () => {
    expect(await errorsFor({ ...base, format: 'DWG' })).toEqual(['format']);
    expect(await errorsFor({ ...base, format: 'ifc' })).toEqual(['format']);
  });

  it('enforces the name, schema and filename length limits', async () => {
    expect(await errorsFor({ ...base, name: '' })).toEqual(['name']);
    expect(await errorsFor({ ...base, name: 'x'.repeat(256) })).toEqual(['name']);
    expect(await errorsFor({ ...base, ifcSchema: 'x'.repeat(21), originalFilename: 'x'.repeat(256) })).toEqual(['ifcSchema', 'originalFilename']);
  });

  it('requires a storage key', async () => {
    expect(await errorsFor({ name: 'm' })).toEqual(['storageKey']);
  });
});
