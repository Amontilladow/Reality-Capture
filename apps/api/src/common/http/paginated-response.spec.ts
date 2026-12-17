import { paginatedResponse } from './paginated-response';

describe('paginatedResponse', () => {
  it('moves page counters into meta and drops any other fields', () => {
    const result = { data: [{ id: 'a' }], page: 2, perPage: 10, total: 11, totalPages: 2, extra: true };
    expect(paginatedResponse(result)).toEqual({
      data: [{ id: 'a' }],
      meta: { page: 2, perPage: 10, total: 11, totalPages: 2 },
      error: null,
    });
  });
});

describe('paginatedResponse with reshaped data', () => {
  it('keeps the page counters', () => {
    const result = { data: [1], page: 1, perPage: 5, total: 1, totalPages: 1 };
    expect(paginatedResponse(result, { messages: result.data })).toEqual({
      data: { messages: [1] },
      meta: { page: 1, perPage: 5, total: 1, totalPages: 1 },
      error: null,
    });
  });
});
