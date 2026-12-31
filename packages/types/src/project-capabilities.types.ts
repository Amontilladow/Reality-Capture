import type { CompanyRole } from './user.types';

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
  'reportsShare', 'nexusManage',
] as const;

export type ProjectCapability = typeof PROJECT_CAPABILITIES[number];
export type ProjectCapabilities = Record<ProjectCapability, boolean>;

/**
 * Company titles that may not do this, whatever their project role or grants say (owner, 31 Dec 2026): a Project
 * Manager or Project Director neither creates RFIs nor adds site captures, even as Project Lead. Evidence photos on
 * issues and QA/QC records are not site captures.
 */
export const ROLES_REFUSED: Partial<Record<ProjectCapability, readonly CompanyRole[]>> = {
  rfisCreate: ['project_manager', 'project_director'],
  capturesCreate: ['project_manager', 'project_director', 'construction_manager'],
};

export const isRoleRefused = (role: CompanyRole, capability: ProjectCapability): boolean =>
  ROLES_REFUSED[capability]?.includes(role) ?? false;
