import { buildRequestPdf, type PdfRequest } from './request-pdf';

const base: PdfRequest = {
  number: 1, status: 'pending', typeName: 'Leave Application', typeKind: 'leave', formCode: null, brand: 'm4',
  data: { leaveType: 'annual', from: '2026-12-28', to: '2027-01-10', totalDays: 14, employee: { name: 'Test User', employeeNo: 'M-1' } },
  hrData: {}, fulfilData: {}, fields: [], requesterName: 'Test User', requesterSignature: null, submittedAt: '2026-12-09T05:00:00Z', projectName: null, steps: [],
};
const isPdf = (b: Buffer) => b.subarray(0, 5).toString() === '%PDF-';

describe('request PDF', () => {
  it('builds the leave form, even from a pending request with no signatures', async () => {
    expect(isPdf(await buildRequestPdf(base))).toBe(true);
  });
  it('builds the IT form and a future (generic) type', async () => {
    const it = await buildRequestPdf({ ...base, typeKind: 'it', brand: 'mfour', data: { items: ['email_id', 'other_hardware'], otherHardware: 'Monitor', employee: {} } });
    const generic = await buildRequestPdf({ ...base, typeKind: 'generic', typeName: 'Business Card', fields: [{ key: 'qty', label: 'Quantity', type: 'number' }], data: { qty: 200, employee: {} } });
    expect(isPdf(it)).toBe(true);
    expect(isPdf(generic)).toBe(true);
  });
  it('does not fail on characters the standard fonts cannot draw (Arabic names, emoji)', async () => {
    const pdf = await buildRequestPdf({ ...base, data: { ...base.data, employee: { name: 'محمد علي 😀', employeeNo: 'M-2' } }, status: 'rejected',
      steps: [{ id: 's', roleKey: 'department_head', label: 'Dept', status: 'rejected', actedAt: '2026-12-10T08:00:00Z', comment: 'غير مناسب', actedByName: 'Head', signature: null }] });
    expect(isPdf(pdf)).toBe(true);
  });
  it('ignores a signature image that is not a valid PNG or JPEG instead of failing', async () => {
    expect(isPdf(await buildRequestPdf({ ...base, requesterSignature: Buffer.from('not an image') }))).toBe(true);
  });
});
