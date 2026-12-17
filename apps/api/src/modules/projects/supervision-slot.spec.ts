import { PROJECT_ORGANIZATION_SLOTS, PROJECT_ORGANIZATION_SLOT_LABELS } from '@engineeringos/types';

// Supervision Consultant is its own project organization, separate from the Main Contractor and the other parties,
// and its slot id fits the existing VARCHAR(20) columns.
describe('Supervision Consultant organization slot', () => {
  it('is a sixth, distinct slot with its own label', () => {
    expect(PROJECT_ORGANIZATION_SLOTS).toContain('supervision');
    expect(PROJECT_ORGANIZATION_SLOTS).toHaveLength(6);
    expect(PROJECT_ORGANIZATION_SLOT_LABELS.supervision).toBe('Supervision Consultant');
    expect(PROJECT_ORGANIZATION_SLOT_LABELS.supervision).not.toBe(PROJECT_ORGANIZATION_SLOT_LABELS.main_contractor);
  });

  it('every slot id fits the VARCHAR(20) columns that store it', () => {
    for (const slot of PROJECT_ORGANIZATION_SLOTS) expect(slot.length).toBeLessThanOrEqual(20);
  });
});
