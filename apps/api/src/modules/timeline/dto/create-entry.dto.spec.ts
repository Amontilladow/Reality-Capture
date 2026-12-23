import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTimelineEntryDto } from './create-entry.dto';

const base = { phase: 'structure', entryDate: '2026-01-15', title: 'Level 3 slab pour' };
const errorsFor = async (input: object) =>
  (await validate(plainToInstance(CreateTimelineEntryDto, input))).map((e) => e.property);

describe('CreateTimelineEntryDto', () => {
  it('accepts the minimal entry and a full one with optional ids', async () => {
    expect(await errorsFor(base)).toEqual([]);
    expect(await errorsFor({
      ...base, description: 'd', workType: 'concrete',
      locationId: '7f1d2a8e-1c2b-4d3e-9f4a-5b6c7d8e9f01', captureId: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
    })).toEqual([]);
  });

  it('rejects a phase outside the construction phase list', async () => {
    expect(await errorsFor({ ...base, phase: 'party' })).toEqual(['phase']);
  });

  it('requires an ISO date and a string title', async () => {
    expect(await errorsFor({ ...base, entryDate: 'yesterday' })).toEqual(['entryDate']);
    expect(await errorsFor({ phase: 'handover', entryDate: '2026-01-15' })).toEqual(['title']);
  });

  it('rejects non-uuid location and capture ids', async () => {
    expect((await errorsFor({ ...base, locationId: 'loc-1', captureId: '123' })).sort()).toEqual(['captureId', 'locationId']);
  });
});
