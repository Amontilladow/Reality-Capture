import { pageWindow } from './page-window';

describe('pageWindow', () => {
  it('defaults to page 1 of 20 rows', () => {
    expect(pageWindow({})).toEqual({ page: 1, perPage: 20, offset: 0 });
  });

  it('computes the offset from the page and caps perPage at 100', () => {
    expect(pageWindow({ page: 3, perPage: 25 })).toEqual({ page: 3, perPage: 25, offset: 50 });
    expect(pageWindow({ page: 2, perPage: 500 })).toEqual({ page: 2, perPage: 100, offset: 100 });
  });

  it('takes a list-specific default and cap', () => {
    expect(pageWindow({}, { defaultPerPage: 50, maxPerPage: 200 })).toEqual({ page: 1, perPage: 50, offset: 0 });
    expect(pageWindow({ page: 2, perPage: 300 }, { defaultPerPage: 50, maxPerPage: 200 })).toEqual({ page: 2, perPage: 200, offset: 200 });
    expect(pageWindow({ perPage: 1000 }, { defaultPerPage: 25 })).toEqual({ page: 1, perPage: 100, offset: 0 });
  });
});
