import { ModulePage } from './ModulePage';

export default function DrawingManagementPage() {
  return (
    <ModulePage
      path="/product/drawing-management"
      crumb="Drawing management"
      h1="Construction drawing management for site and engineering teams"
      intro="M4OS keeps construction drawings in one place and lets site and office teams raise issues, snags and RFIs against them, so every open item is tied to the drawing and location it concerns."
      heading="How drawing management works in M4OS"
      points={[
        { name: 'Register drawings', body: 'Register individual drawings with a title, drawing number and discipline in the site drawing hub.' },
        { name: 'Import a drawing package', body: 'Import a package of drawings. Items the system is not sure about wait in a review queue for a person to confirm.' },
        { name: 'Pin issues to the drawing', body: 'Issues are pinned on the floor plan, each with an owner and a deadline, so the location of a problem is never in doubt.' },
        { name: 'Raise RFIs against a drawing', body: 'RFIs are raised against the drawing they relate to, so the question and the drawing stay together.' },
      ]}
      notTitle="What it is not"
      notBody="M4OS does not claim to be a document control system, a common data environment or a drawing revision-control workflow. It keeps drawings and the site records that refer to them together."
      related={[{ to: '/product/bim-coordination', label: 'BIM and construction coordination' }, { to: '/product/reality-capture', label: 'the Reality Capture module' }]}
    />
  );
}
