import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateProjectContractorDto, RenameProjectContractorDto } from './project-contractor.dto';

const errorsFor = async (cls: new () => object, input: object) =>
  (await validate(plainToInstance(cls, input))).map((e) => e.property).sort();

describe('project contractor DTOs', () => {
  it('CreateProjectContractorDto accepts a known party type and a name', async () => {
    expect(await errorsFor(CreateProjectContractorDto, { partyType: 'main_contractor', name: 'BuildCo' })).toEqual([]);
    expect(await errorsFor(CreateProjectContractorDto, { partyType: 'subcontractor', name: 'MEP Ltd' })).toEqual([]);
  });

  it('CreateProjectContractorDto rejects an unknown party type and an empty or over-long name', async () => {
    expect(await errorsFor(CreateProjectContractorDto, { partyType: 'consultant', name: '' })).toEqual(['name', 'partyType']);
    expect(await errorsFor(CreateProjectContractorDto, { partyType: 'subcontractor', name: 'x'.repeat(256) })).toEqual(['name']);
  });

  it('RenameProjectContractorDto requires a non-empty name of at most 255 characters', async () => {
    expect(await errorsFor(RenameProjectContractorDto, { name: 'x'.repeat(255) })).toEqual([]);
    expect(await errorsFor(RenameProjectContractorDto, {})).toEqual(['name']);
    expect(await errorsFor(RenameProjectContractorDto, { name: 42 })).toEqual(['name']);
  });
});
