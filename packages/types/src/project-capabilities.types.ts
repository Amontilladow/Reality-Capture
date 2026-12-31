/**
 * The write actions a project screen can offer. GET /projects/:projectId/my-access answers which of them the server
 * will accept from the signed-in user, so screens do not offer buttons that end in a refusal. Every request is still
 * checked again when it is made.
 */
export const PROJECT_CAPABILITIES = [
  'issuesCreate', 'issuesEdit',
  'snagsCreate', 'snagsEdit', 'snagsVerify', 'snagsDelete',
  'rfisCreate', 'rfisEdit', 'rfisRespond', 'rfisReview', 'rfisClose', 'rfisAttach', 'rfisDelete', 'rfisLetter',
  'qaqcWrite',
  'snagsContribute', 'rfisComment', 'rfisRemind', 'emailSend', 'teamManage',
  'bimCreate', 'bimEdit', 'bimDelete',
  'capturesCreate', 'capturesManage', 'alignReality',
  'floorPlansCreate', 'floorPlansEdit', 'floorPlansDelete',
  'riskManage', 'riskExport',
  'reportsShare', 'nexusManage',
] as const;

export type ProjectCapability = typeof PROJECT_CAPABILITIES[number];
export type ProjectCapabilities = Record<ProjectCapability, boolean>;
