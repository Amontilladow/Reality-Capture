import { describe, it, expect } from 'vitest';
import { classifyQrText } from './qr-reader';

const ORIGIN = 'https://m4os.com';
const TOKEN = 'AbC_dEf-GhIjKlMnOpQrStUvWxYz0123';

describe('classifyQrText', () => {
  it('opens only exact share links from this site directly', () => {
    expect(classifyQrText(`https://m4os.com/q/${TOKEN}`, ORIGIN)).toEqual({ kind: 'm4os', path: `/q/${TOKEN}` });
    expect(classifyQrText(`  https://m4os.com/q/${TOKEN}\n`, ORIGIN).kind).toBe('m4os');
  });

  it('treats look-alike or other addresses as plain links the person must tap', () => {
    for (const t of [
      `https://m4os.com.evil.example/q/${TOKEN}`, `https://evil.example/q/${TOKEN}`, `http://m4os.com/q/${TOKEN}`,
      `https://m4os.com/q/${TOKEN}?next=https://evil.example`, `https://m4os.com/other/${TOKEN}`, 'https://m4os.com/q/short',
    ]) expect(classifyQrText(t, ORIGIN).kind).toBe('link');
  });

  it('never turns scripts or plain text into something openable', () => {
    expect(classifyQrText('javascript:alert(1)', ORIGIN)).toEqual({ kind: 'text', text: 'javascript:alert(1)' });
    expect(classifyQrText('WIFI:S:x;T:WPA;P:y;;', ORIGIN).kind).toBe('text');
    expect(classifyQrText('hello', ORIGIN).kind).toBe('text');
  });
});

describe('classifyQrText edge forms', () => {
  it('does not treat a share-link lookalike with an empty query or fragment as ours', () => {
    expect(classifyQrText(`https://m4os.com/q/${TOKEN}?`, ORIGIN).kind).toBe('link');
    expect(classifyQrText(`https://m4os.com/q/${TOKEN}#`, ORIGIN).kind).toBe('link');
  });
});
