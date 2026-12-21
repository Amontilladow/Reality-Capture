import { describe, it, expect } from 'vitest';
import { inclusiveDays } from '../../components/requests/RequestForm';
import { requestRef } from './requests.api';

describe('requests helpers', () => {
  it('counts leave days inclusively', () => {
    expect(inclusiveDays('2026-12-20', '2026-12-20')).toBe(1);
    expect(inclusiveDays('2026-12-20', '2026-12-31')).toBe(12);
    expect(inclusiveDays('2026-12-31', '2026-12-20')).toBeNull();
  });
  it('formats a reference', () => {
    expect(requestRef({ number: 7, typeKind: 'leave' } as never)).toBe('LV-0007');
    expect(requestRef({ number: 12, typeKind: 'it' } as never)).toBe('IT-0012');
  });
});
