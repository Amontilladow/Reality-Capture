import { ModulePage } from './ModulePage';

export default function ConstructionProjectManagementPage() {
  return (
    <ModulePage
      path="/product/construction-project-management"
      crumb="Project management"
      h1="Construction project management software built around site and engineering records"
      intro="M4OS covers the site-facing side of construction projects: issues, snagging, RFIs, quality records and progress reports, each tied to the building, level and drawing it concerns."
      heading="What M4OS manages"
      points={[
        { name: 'Issues with an owner and deadline', body: 'Issues are pinned on the floor plan, each with an owner and a deadline.' },
        { name: 'Snags fixed, then verified', body: 'Snags are marked fixed and then verified by a different person.' },
        { name: 'RFIs against a drawing', body: 'RFIs are raised against the drawing they relate to and tracked until answered.' },
        { name: 'QA/QC records', body: 'Non-conformance reports are closed in two steps, with the closure confirmed by a different person.' },
        { name: 'Risk scoring from project records', body: 'The Risk Engine scores exposure from project records, and a person can assess or override a score.' },
        { name: 'Reports from project records', body: 'Progress reports are built from project records.' },
      ]}
      notTitle="Scope: what M4OS does not replace"
      notBody="M4OS addresses engineering and construction operations workflows: site records, coordination and sign-off. It does not replace comprehensive scheduling, cost-control, estimating or enterprise project-management systems, and it is designed to sit alongside them."
      related={[{ to: '/product/drawing-management', label: 'construction drawing management' }, { to: '/product/bim-coordination', label: 'BIM and construction coordination' }]}
    />
  );
}
