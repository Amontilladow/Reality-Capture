import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CheckoutDto } from './checkout.dto';

const errorsFor = async (input: object) => (await validate(plainToInstance(CheckoutDto, input))).map((e) => e.property).sort();

describe('CheckoutDto', () => {
  it('accepts any non-empty tier (checked against live plans later) and a URL, including a TLD-less dev host', async () => {
    expect(await errorsFor({ tier: 'pro', returnUrl: 'https://app.example.com/billing' })).toEqual([]);
    expect(await errorsFor({ tier: 'enterprise', returnUrl: 'http://localhost:3000/billing' })).toEqual([]);
  });

  it('rejects an empty tier and a non-URL return address', async () => {
    expect(await errorsFor({ tier: '', returnUrl: 'not a url' })).toEqual(['returnUrl', 'tier']);
    expect(await errorsFor({})).toEqual(['returnUrl', 'tier']);
  });
});
