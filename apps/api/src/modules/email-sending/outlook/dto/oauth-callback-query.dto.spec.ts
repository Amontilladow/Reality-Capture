import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { EmailOAuthCallbackQueryDto } from './oauth-callback-query.dto';

const errorsFor = async (input: object) =>
  (await validate(plainToInstance(EmailOAuthCallbackQueryDto, input))).map((e) => e.property).sort();

describe('EmailOAuthCallbackQueryDto', () => {
  it('accepts a successful callback, a declined one and an empty one (the controller decides the outcome)', async () => {
    expect(await errorsFor({ code: 'abc', state: 'signed' })).toEqual([]);
    expect(await errorsFor({ error: 'access_denied' })).toEqual([]);
    expect(await errorsFor({})).toEqual([]);
  });

  it('rejects non-string values such as repeated query parameters', async () => {
    expect(await errorsFor({ code: ['a', 'b'], state: 1, error: { x: 1 } })).toEqual(['code', 'error', 'state']);
  });
});
