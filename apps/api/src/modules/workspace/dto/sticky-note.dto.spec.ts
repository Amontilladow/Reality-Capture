import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateUserTaskDto, UpdateUserTaskDto } from './workspace.dto';

const errs = async (cls: new () => object, body: object) => (await validate(plainToInstance(cls, body))).map((e) => e.property);

describe('sticky note fields on tasks', () => {
  it('accepts colour, pin and reminder', async () => {
    expect(await errs(CreateUserTaskDto, { title: 'x', color: 'pink', pinned: true, remindMinutes: 15 })).toEqual([]);
  });
  it('lets an update clear colour and reminder with null', async () => {
    expect(await errs(UpdateUserTaskDto, { color: null, remindMinutes: null })).toEqual([]);
  });
  it('rejects an unknown colour, reminder length or pin value', async () => {
    expect((await errs(CreateUserTaskDto, { title: 'x', color: 'chartreuse' }))).toContain('color');
    expect((await errs(CreateUserTaskDto, { title: 'x', remindMinutes: 7 }))).toContain('remindMinutes');
    expect((await errs(UpdateUserTaskDto, { pinned: 'yes' }))).toContain('pinned');
  });
});
