import { insertedColumns, updatedColumns } from './sql-columns';

function record(strings: TemplateStringsArray, ...values: unknown[]) {
  return { text: strings.join('?'), values };
}

describe('insertedColumns', () => {
  it('pairs columns with bound values and literals', () => {
    const call = record`INSERT INTO audit_log (company_id, action, resource_type, changes, metadata) VALUES (${'c1'}, ${'rfi.closed'}, 'rfi', ${null}, COALESCE(${'{}'}, '{}')) RETURNING id`;
    expect(insertedColumns(call)).toEqual({ company_id: 'c1', action: 'rfi.closed', resource_type: 'rfi', changes: null, metadata: '{}' });
  });
});

describe('updatedColumns', () => {
  it('reads plain and CASE assignments, skipping unbound ones', () => {
    const call = record`UPDATE rfis SET
      status = ${'closed'},
      closed_at = CASE WHEN ${true} THEN NOW() ELSE closed_at END,
      closed_by = CASE WHEN ${true} THEN ${'u1'}::uuid ELSE closed_by END,
      updated_at = NOW()
      WHERE id = ${'r1'}`;
    expect(updatedColumns(call)).toEqual({ status: 'closed', closed_at: true, closed_by: 'u1' });
  });
});
