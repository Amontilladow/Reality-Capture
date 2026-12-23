import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateElementStatusDto } from './update-element-status.dto';

const errorsFor = async (input: object) => (await validate(plainToInstance(UpdateElementStatusDto, input))).map((e) => e.property).sort();

describe('UpdateElementStatusDto', () => {
  it('accepts any non-empty status (free-text column) with optional completion and evidence capture', async () => {
    expect(await errorsFor({ status: 'in_progress' })).toEqual([]);
    expect(await errorsFor({ status: 'a_future_status', completionPct: 0 })).toEqual([]);
    expect(await errorsFor({ status: 'complete', completionPct: 100, captureId: '7f1d2a8e-1c2b-4d3e-9f4a-5b6c7d8e9f01' })).toEqual([]);
  });

  it('rejects an empty or over-long status', async () => {
    expect(await errorsFor({ status: '' })).toEqual(['status']);
    expect(await errorsFor({ status: 'x'.repeat(51) })).toEqual(['status']);
  });

  it('keeps completion a whole number from 0 to 100 and the capture a uuid', async () => {
    expect(await errorsFor({ status: 's', completionPct: 101 })).toEqual(['completionPct']);
    expect(await errorsFor({ status: 's', completionPct: -1 })).toEqual(['completionPct']);
    expect(await errorsFor({ status: 's', completionPct: 50.5 })).toEqual(['completionPct']);
    expect(await errorsFor({ status: 's', captureId: 'photo-1' })).toEqual(['captureId']);
  });
});
