// Starting checklists a project can take and then edit. They are prompts for a competent inspector, not a statement of what
// any law or code requires.
const LISTS: Record<string, string[]> = {
  'General site safety': ['Access and egress routes are clear and safe', 'Edges and openings are protected', 'Warning signs and barriers are in place', 'Site lighting is adequate', 'First-aid box and trained first aider are available', 'Emergency assembly point is marked'],
  'Scaffolding': ['Inspection tag is present and in date', 'Base plates and sole boards are in place', 'Platforms are fully boarded', 'Guardrails, mid-rails and toe boards are fitted', 'Ties and bracing are complete', 'Safe ladder or stair access is provided'],
  'Excavations': ['Permit or clearance for underground services is in place', 'Sides are shored, benched or battered', 'Spoil and plant are kept back from the edge', 'Barriers and access ladders are in place', 'No water build-up or signs of collapse'],
  'Lifting equipment': ['Third-party certificate is in date', 'Safe working load is marked', 'Daily pre-use check is recorded', 'No visible damage or leaks', 'Operator holds a valid licence'],
  'Cranes and lifting accessories': ['Lift plan is available for this operation', 'Crane and accessory certificates are in date', 'Slings, shackles and hooks are undamaged', 'Exclusion zone is set up', 'Appointed rigger and banksman are present', 'Ground bearing and outriggers are checked'],
  'Electrical safety': ['Distribution boards are closed and locked', 'Earth leakage protection is tested', 'Cables are undamaged and routed off the floor', 'Plugs and sockets are industrial type', 'Only authorised electricians work on panels'],
  'Fire safety': ['Extinguishers are in place and in date', 'Escape routes are clear and signed', 'Alarm can be heard in this area', 'Flammable materials are stored correctly', 'Hot work has a fire watch'],
  'Housekeeping': ['Walkways are free of trip hazards', 'Waste is segregated and removed', 'Materials are stacked safely', 'Nails and sharp edges are removed', 'Welfare and rest areas are clean'],
  'Work at height': ['A risk assessment covers this work', 'Collective protection is used before personal protection', 'Harnesses are inspected and anchored', 'Ladders are secured and suitable', 'Areas below are protected from falling objects'],
  'Temporary works': ['Approved design and drawings are on site', 'Installed as per the design', 'Permit to load is signed', 'No unauthorised alteration', 'Inspection record is up to date'],
  'Plant and machinery': ['Operator is trained and licensed', 'Pre-use check is completed', 'Guards and emergency stops work', 'Reversing alarm and beacon work', 'Pedestrians are separated from plant'],
  'PPE': ['Helmets are worn', 'Safety footwear is worn', 'High-visibility clothing is worn', 'Task-specific PPE is worn (eyes, hearing, respiratory, hands)', 'PPE is in good condition'],
  'Welfare facilities': ['Drinking water is available', 'Toilets and washing facilities are clean', 'Shaded or cooled rest area is provided', 'Eating area is hygienic', 'Heat stress controls are in place'],
  'Environmental compliance': ['Waste is segregated and labelled', 'Chemicals are stored with secondary containment', 'Spill kit is available', 'Dust suppression is in use', 'Noise is controlled', 'Wastewater is not discharged to ground or drain'],
};

export const STANDARD_CHECKLISTS = Object.entries(LISTS).map(([name, labels]) => ({
  name,
  items: labels.map((label, i) => ({ id: `i${i + 1}`, label, type: 'pass_fail' as const })),
}));
