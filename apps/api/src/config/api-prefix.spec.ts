import { apiPath } from './api-prefix';

describe('apiPath', () => {
  it('anchors a pattern at the global prefix', () => {
    const pattern = apiPath(String.raw`\/projects\/[^/]+\/rfis(\/|$)`);
    expect(pattern.test('/api/v1/projects/p1/rfis')).toBe(true);
    expect(pattern.test('/api/v1/projects/p1/rfis/r1')).toBe(true);
    expect(pattern.test('/api/v2/projects/p1/rfis')).toBe(false);
    expect(pattern.test('/x/api/v1/projects/p1/rfis')).toBe(false);
  });
});
