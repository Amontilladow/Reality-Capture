import { describe, it, expect } from 'vitest';
import { decodeHtmlEntities } from './html-entities';

// User test 19 Dec 2026: Mail showed "Receipts &amp; Confirmations".
describe('decodeHtmlEntities', () => {
  it('decodes escaped folder names for display', () => {
    expect(decodeHtmlEntities('Receipts &amp; Confirmations')).toBe('Receipts & Confirmations');
    expect(decodeHtmlEntities('A &lt;B&gt; &quot;C&quot; &#39;D&#39; &#38; &#x26;')).toBe('A <B> "C" \'D\' & &');
  });
  it('decodes &amp;lt; only once', () => {
    expect(decodeHtmlEntities('&amp;lt;')).toBe('&lt;');
  });
});
