import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateUserTaskDto, UpdateUserTaskDto } from './workspace.dto';

const check = async (cls: new () => object, body: object) => validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true });

describe('personal task DTOs: repeat, steps and link', () => {
  it('accepts a repeat rule, a checklist and an https link', async () => {
    expect(await check(CreateUserTaskDto, { title: 'Weekly site report', repeatRule: 'weekly', steps: [{ text: 'Collect photos', done: false }], sourceUrl: 'https://outlook.office.com/mail/id/123' })).toEqual([]);
  });
  it('lets a task stop repeating or drop its link with null', async () => {
    expect(await check(UpdateUserTaskDto, { repeatRule: null, sourceUrl: null })).toEqual([]);
  });
  it('rejects an unknown rule, javascript: links, bad steps and an over-long checklist', async () => {
    expect(await check(CreateUserTaskDto, { title: 'x', repeatRule: 'yearly' })).not.toEqual([]);
    expect(await check(CreateUserTaskDto, { title: 'x', sourceUrl: 'javascript:alert(1)' })).not.toEqual([]);
    expect(await check(CreateUserTaskDto, { title: 'x', steps: [{ text: '', done: false }] })).not.toEqual([]);
    expect(await check(CreateUserTaskDto, { title: 'x', steps: [{ text: 'a' }] })).not.toEqual([]);
    expect(await check(CreateUserTaskDto, { title: 'x', steps: Array.from({ length: 51 }, () => ({ text: 'a', done: false })) })).not.toEqual([]);
  });
});
