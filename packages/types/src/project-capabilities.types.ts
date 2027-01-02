import { OUTSIDE_PARTY_ROLES, type CompanyRole } from './user.types';

/**
 * The write actions a project screen can offer. GET /projects/:projectId/my-access answers which of them the server
 * will accept from the signed-in user, so screens do not offer buttons that end in a refusal. Every request is still
 * checked again when it is made.
 */
export const PROJECT_CAPABILITIES = [
  'issuesCreate', 'issuesEdit',
  'snagsCreate', 'snagsEdit', 'snagsVerify', 'snagsDelete',
  'rfisCreate', 'rfisEdit', 'rfisRespond', 'rfisReview', 'rfisClose', 'rfisAttach', 'rfisDelete', 'rfisLetter',
  'qaqcWrite', 'qaqcRespond',
  'snagsContribute', 'rfisComment', 'rfisRemind', 'emailSend', 'teamManage',
  'bimCreate', 'bimEdit', 'bimDelete',
  'capturesCreate', 'capturesManage', 'alignReality',
  'floorPlansCreate', 'floorPlansEdit', 'floorPlansDelete',
  'riskManage', 'riskExport',
  'reportsShare', 'nexusManage', 'nexusQuantities',
] as const;

export type ProjectCapability = typeof PROJECT_CAPABILITIES[number];
export type ProjectCapabilities = Record<ProjectCapability, boolean>;

/**
 * Company titles that may not do this, whatever their project role or grants say (owner, 31 Dec 2026): a Project
 * Manager or Project Director neither creates RFIs nor adds site captures, even as Project Lead. Evidence photos on
 * issues and QA/QC records are not site captures. Outside parties add none: site capture is VYRA's work.
 */
export const ROLES_REFUSED: Partial<Record<ProjectCapability, readonly CompanyRole[]>> = {
  rfisCreate: ['project_manager', 'project_director'],
  capturesCreate: ['project_manager', 'project_director', 'construction_manager', ...OUTSIDE_PARTY_ROLES],
};

export const isRoleRefused = (role: CompanyRole, capability: ProjectCapability): boolean =>
  ROLES_REFUSED[capability]?.includes(role) ?? false;

/**
 * Quantity surveying titles that enter and edit NEXUS quantities on projects they belong to, without a grant (owner,
 * 31 Dec 2026): BOQ import, measurement rules, BOQ mapping, adjustments and executed quantities. Approving and
 * verifying stay with whoever manages project records.
 */
export const QUANTITY_EDITOR_ROLES: readonly CompanyRole[] = ['project_quantity_surveyor', 'senior_project_quantity_surveyor', 'quantity_surveyor', 'senior_quantity_surveyor', 'commercial_manager'];
