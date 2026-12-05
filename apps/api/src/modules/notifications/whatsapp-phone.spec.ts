import { normalizeE164 } from './whatsapp-phone';

describe('normalizeE164: a country code is required, nothing is guessed', () => {
  it.each([
    ['+971 50 123 4567', '971501234567'],
    ['00971501234567', '971501234567'],
    ['+44 (20) 7946-0958', '442079460958'],
    ['  +971501234567 ', '971501234567'],
  ])('accepts %s', (input, out) => expect(normalizeE164(input)).toBe(out));

  it.each([
    ['050 123 4567'], ['0501234567'], ['501234567'], ['+12345'], ['+0501234567'], ['+9715012345678901234'],
    ['abc'], ['+971 50 abc 4567'], [''], [null], [undefined],
  ])('refuses %p', (input) => expect(normalizeE164(input as string | null | undefined)).toBeNull());
});
