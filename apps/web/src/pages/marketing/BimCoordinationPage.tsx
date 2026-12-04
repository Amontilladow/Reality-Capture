import { ModulePage } from './ModulePage';

export default function BimCoordinationPage() {
  return (
    <ModulePage
      path="/product/bim-coordination"
      crumb="BIM coordination"
      h1="BIM and construction coordination in one platform"
      intro="M4OS brings BIM models into the same platform as site drawings, issues and RFIs, so model coordination and site work share one record."
      heading="How BIM coordination works in M4OS"
      points={[
        { name: 'Upload IFC models', body: 'Upload IFC models to a project and explore them in a 3D viewer in the browser.' },
        { name: 'Link issues to the model', body: 'Connect issues and pins to elements in the model, so a coordination problem points to the exact part of the building.' },
        { name: 'One record for site and BIM teams', body: 'Issues raised from the model and issues raised on site drawings live in the same project record.' },
      ]}
      note={{ title: 'Beta status', body: 'The BIM features are in beta. Some geometry may not display exactly as it does in the authoring software, so check critical details in the source model.' }}
      notTitle="What it is not"
      notBody="M4OS does not create or edit BIM models. It lets teams view uploaded IFC models and connect coordination issues to them."
      related={[{ to: '/product/drawing-management', label: 'construction drawing management' }, { to: '/product/construction-project-management', label: 'construction project management' }]}
    />
  );
}
