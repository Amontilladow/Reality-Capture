import { registerAs } from '@nestjs/config';
import type { CompanyRole } from '@engineeringos/types';

// Section 12 of the AI rebuild spec: initial testing limits, explicitly NOT
// meant to be permanent; centralized here (env-overridable) rather than
// hard-coded in AiUsageService, so they can later move to an admin-editable
// DB-backed config without touching any call site. Roles not listed fall
// back to the 'default' bucket (spec's "OTHER / STANDARD USER").
export interface AiRoleLimit {
  dailyLimit: number;
  perMinuteLimit: number;
}

const DEFAULT_LIMITS: Record<string, AiRoleLimit> = {
  super_admin:          { dailyLimit: 100, perMinuteLimit: 20 },
  company_admin:        { dailyLimit: 100, perMinuteLimit: 20 },
  technical_director:   { dailyLimit: 30,  perMinuteLimit: 10 },
  engineering_manager:  { dailyLimit: 30,  perMinuteLimit: 10 },
  bim_manager:          { dailyLimit: 30,  perMinuteLimit: 10 },
  project_manager:      { dailyLimit: 30,  perMinuteLimit: 10 },
  construction_manager: { dailyLimit: 30,  perMinuteLimit: 10 },
  qa_qc_manager:        { dailyLimit: 30,  perMinuteLimit: 10 },
  commercial_manager:   { dailyLimit: 30,  perMinuteLimit: 10 },
  consultant:           { dailyLimit: 30,  perMinuteLimit: 10 },
  client_representative:{ dailyLimit: 30,  perMinuteLimit: 10 },
  // CTO spec section 22: Project Engineer is one of the three restricted
  // site-facing roles, limited like the spec's "Site Engineer" bucket
  // (20/day, 5/min) rather than the general 30/day manager bucket.
  project_engineer:      { dailyLimit: 20,  perMinuteLimit: 5  },
  // Org-category sprint additions (packages/types/src/user.types.ts);
  // the AI Assistant isn't part of that sprint's permission matrix (owner's
  // matrix section 7: "unchanged from existing behavior"), so these just
  // need a sensible bucket, same manager-tier default as the rest of
  // Management/Document Control above.
  chairman:                     { dailyLimit: 30, perMinuteLimit: 10 },
  general_manager:              { dailyLimit: 30, perMinuteLimit: 10 },
  operations_manager:           { dailyLimit: 30, perMinuteLimit: 10 },
  project_document_controller:  { dailyLimit: 30, perMinuteLimit: 10 },
  // Individual-contributor placeholders: same lower bucket as
  // project_engineer/the default, not the manager-tier one above.
  document_control_assistant:   { dailyLimit: 20, perMinuteLimit: 5  },
  engineering_team_member:      { dailyLimit: 20, perMinuteLimit: 5  },
  qaqc_team_member:             { dailyLimit: 20, perMinuteLimit: 5  },
  project_director: { dailyLimit: 30, perMinuteLimit: 10 },
  architect: { dailyLimit: 20, perMinuteLimit: 5 },
  architectural_draftsman: { dailyLimit: 20, perMinuteLimit: 5 },
  architectural_bim_modeler: { dailyLimit: 20, perMinuteLimit: 5 },
  civil_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  structural_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  geotechnical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  land_surveyor: { dailyLimit: 20, perMinuteLimit: 5 },
  civil_draftsman: { dailyLimit: 20, perMinuteLimit: 5 },
  civil_bim_modeler: { dailyLimit: 20, perMinuteLimit: 5 },
  mechanical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  electrical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  plumbing_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  fire_fighting_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  mep_coordinator: { dailyLimit: 20, perMinuteLimit: 5 },
  mep_draftsman: { dailyLimit: 20, perMinuteLimit: 5 },
  mep_bim_modeler: { dailyLimit: 20, perMinuteLimit: 5 },
  technical_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  bim_coordinator: { dailyLimit: 20, perMinuteLimit: 5 },
  materials_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  qaqc_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  qaqc_inspector: { dailyLimit: 20, perMinuteLimit: 5 },
  civil_operations_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  mep_operations_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  mep_general_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  it_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  civil_bim_coordinator: { dailyLimit: 20, perMinuteLimit: 5 },
  bim_lead: { dailyLimit: 20, perMinuteLimit: 5 },
  project_admin: { dailyLimit: 20, perMinuteLimit: 5 },
  noc_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_architect: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_civil_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_structural_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_geotechnical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_mechanical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_electrical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_plumbing_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_fire_fighting_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_materials_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_project_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_qaqc_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_noc_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  client_project_director: { dailyLimit: 30, perMinuteLimit: 10 },
  client_project_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  development_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_client_civil_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  client_civil_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_client_mep_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  client_mep_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  client_contracts_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  client_document_controller: { dailyLimit: 30, perMinuteLimit: 10 },
  client_facility_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_project_director: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_project_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_pmc_civil_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_civil_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_pmc_mep_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_mep_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_pmc_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_pmc_qaqc_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_qaqc_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_cost_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_contracts_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_hse_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_document_controller: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_design_director: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_design_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_ldc_architect: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_architect: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_ldc_structural_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_structural_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_ldc_mechanical_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_mechanical_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_ldc_electrical_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_electrical_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_bim_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_document_controller: { dailyLimit: 30, perMinuteLimit: 10 },
  planning_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  client_planning_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_client_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  client_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  pmc_planning_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_planning_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_ldc_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_resident_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  resident_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_supervision_civil_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  supervision_civil_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_supervision_mechanical_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  supervision_mechanical_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_supervision_electrical_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  supervision_electrical_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  supervision_planning_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_supervision_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  supervision_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_supervision_qaqc_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  supervision_qaqc_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_supervision_sustainability_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  supervision_sustainability_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  civil_site_inspector: { dailyLimit: 30, perMinuteLimit: 10 },
  mep_site_inspector: { dailyLimit: 30, perMinuteLimit: 10 },
  supervision_hse_officer: { dailyLimit: 30, perMinuteLimit: 10 },
  supervision_document_controller: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_sustainability_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sustainability_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_ldc_sustainability_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  ldc_sustainability_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  tp_design_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_tp_structural_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  cost_consultant_director: { dailyLimit: 30, perMinuteLimit: 10 },
  cost_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_quantity_surveyor: { dailyLimit: 30, perMinuteLimit: 10 },
  quantity_surveyor: { dailyLimit: 30, perMinuteLimit: 10 },
  cost_consultant_planning_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_cost_consultant_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  cost_consultant_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  cost_consultant_document_controller: { dailyLimit: 30, perMinuteLimit: 10 },
  default:               { dailyLimit: 20,  perMinuteLimit: 5  },
};

function parseLimitOverride(envVar: string | undefined, fallback: AiRoleLimit): AiRoleLimit {
  if (!envVar) return fallback;
  const [daily, perMinute] = envVar.split(',').map((n) => parseInt(n.trim(), 10));
  return {
    dailyLimit: Number.isFinite(daily) ? daily : fallback.dailyLimit,
    perMinuteLimit: Number.isFinite(perMinute) ? perMinute : fallback.perMinuteLimit,
  };
}

export default registerAs('ai', () => ({
  // AI_PROVIDER unset or 'auto': pick gemini if GEMINI_API_KEY is present,
  // else anthropic if ANTHROPIC_API_KEY is present, else fail closed at
  // startup (ProviderFactory throws rather than silently running with no
  // provider). Explicit 'gemini'/'anthropic' forces that adapter regardless
  // of which keys are set, so an operator can force a provider error instead
  // of a silent fallback if that's what they want.
  provider: process.env.AI_PROVIDER ?? 'auto',

  gemini: {
    apiKey: process.env.GEMINI_API_KEY ?? '',
    // gemini-2.0-flash was retired by Google (confirmed via a live 404
    // directing us to gemini-3.8-flash). That model, and gemini-3.7-flash
    // after it, both returned 503 "experiencing high demand" in production;
    // gemini-3.5-flash-lite is the first one confirmed actually working
    // end to end (real answers, grounded in real project data, verified in
    // production). GEMINI_MODEL still overrides this whenever Google moves
    // the goalposts again.
    model: process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
    // Owner request, after gemini-3.5-flash-lite ALSO hit a transient 503
    // "experiencing high demand" in production (the third model tier to do
    // so in one day): GeminiProvider now retries a failed request against
    // each of these, in order, before giving up; a different model is
    // very likely a different capacity pool, so a spike on one rarely hits
    // all of them at once. gemini-3.1-flash-lite is Google's current
    // budget-tier model per their own docs; 3.8-flash/3.7-flash are kept in
    // rotation since "experiencing high demand" is explicitly described as
    // usually-temporary, so a model that 503'd earlier today may well have
    // recovered by the time a real request hits it. GEMINI_FALLBACK_MODELS
    // (comma-separated) overrides this list entirely, including to empty
    // ("") to disable fallback.
    fallbackModels: (process.env.GEMINI_FALLBACK_MODELS ?? 'gemini-3.1-flash-lite,gemini-3.8-flash,gemini-3.7-flash')
      .split(',').map((m) => m.trim()).filter(Boolean),
  },
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY ?? '',
    // Owner's choice: Claude Haiku 5.5 for the assistant (fast, low cost,
    // scoped to platform data). Overridable per environment.
    model: process.env.ANTHROPIC_MODEL ?? 'claude-haiku-5-5',
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY ?? '',
    model: process.env.OPENAI_MODEL ?? 'gpt-4o',
  },
  // A third-party OpenAI-compatible gateway (e.g. a multi-model API
  // reseller) rather than OpenAI itself; OpenAICompatibleProvider
  // already supports an arbitrary baseURL (it also backs the BYO
  // "custom_openai_compatible"/"ollama" cases in provider.factory.ts), so
  // this is just RealityCapture's own provider pointed at a different
  // OpenAI-compatible endpoint. CUSTOM_OPENAI_MODEL must match a model
  // name the gateway actually serves; check the provider's own docs/
  // dashboard; this default is a placeholder, not a verified working value.
  customOpenAICompatible: {
    baseUrl: process.env.CUSTOM_OPENAI_BASE_URL ?? '',
    apiKey: process.env.CUSTOM_OPENAI_API_KEY ?? '',
    model: process.env.CUSTOM_OPENAI_MODEL ?? 'gpt-4o',
  },

  // Per-role daily + per-minute request limits ("INITIAL TESTING LIMITS" in
  // the spec, env-overridable as "daily,perMinute", e.g.
  // AI_LIMIT_CONSULTANT=50,15). Not meant to be the last word; an Admin UI
  // writing to a DB-backed table is the natural next step; this is the
  // minimal version that satisfies "configurable, not hard-coded throughout
  // the code" without building that UI now.
  roleLimits: {
    super_admin:           parseLimitOverride(process.env.AI_LIMIT_SUPER_ADMIN, DEFAULT_LIMITS.super_admin),
    company_admin:         parseLimitOverride(process.env.AI_LIMIT_COMPANY_ADMIN, DEFAULT_LIMITS.company_admin),
    technical_director:    parseLimitOverride(process.env.AI_LIMIT_TECHNICAL_DIRECTOR, DEFAULT_LIMITS.technical_director),
    engineering_manager:   parseLimitOverride(process.env.AI_LIMIT_ENGINEERING_MANAGER, DEFAULT_LIMITS.engineering_manager),
    bim_manager:           parseLimitOverride(process.env.AI_LIMIT_BIM_MANAGER, DEFAULT_LIMITS.bim_manager),
    project_manager:       parseLimitOverride(process.env.AI_LIMIT_PROJECT_MANAGER, DEFAULT_LIMITS.project_manager),
    construction_manager:  parseLimitOverride(process.env.AI_LIMIT_CONSTRUCTION_MANAGER, DEFAULT_LIMITS.construction_manager),
    qa_qc_manager:         parseLimitOverride(process.env.AI_LIMIT_QA_QC_MANAGER, DEFAULT_LIMITS.qa_qc_manager),
    commercial_manager:    parseLimitOverride(process.env.AI_LIMIT_COMMERCIAL_MANAGER, DEFAULT_LIMITS.commercial_manager),
    consultant:            parseLimitOverride(process.env.AI_LIMIT_CONSULTANT, DEFAULT_LIMITS.consultant),
    client_representative: parseLimitOverride(process.env.AI_LIMIT_CLIENT_REPRESENTATIVE, DEFAULT_LIMITS.client_representative),
    project_engineer:      parseLimitOverride(process.env.AI_LIMIT_PROJECT_ENGINEER, DEFAULT_LIMITS.project_engineer),
    chairman:                    parseLimitOverride(process.env.AI_LIMIT_CHAIRMAN, DEFAULT_LIMITS.chairman),
    general_manager:             parseLimitOverride(process.env.AI_LIMIT_GENERAL_MANAGER, DEFAULT_LIMITS.general_manager),
    operations_manager:          parseLimitOverride(process.env.AI_LIMIT_OPERATIONS_MANAGER, DEFAULT_LIMITS.operations_manager),
    project_document_controller: parseLimitOverride(process.env.AI_LIMIT_PROJECT_DOCUMENT_CONTROLLER, DEFAULT_LIMITS.project_document_controller),
    document_control_assistant:  parseLimitOverride(process.env.AI_LIMIT_DOCUMENT_CONTROL_ASSISTANT, DEFAULT_LIMITS.document_control_assistant),
    engineering_team_member:     parseLimitOverride(process.env.AI_LIMIT_ENGINEERING_TEAM_MEMBER, DEFAULT_LIMITS.engineering_team_member),
    qaqc_team_member:            parseLimitOverride(process.env.AI_LIMIT_QAQC_TEAM_MEMBER, DEFAULT_LIMITS.qaqc_team_member),
    project_director: parseLimitOverride(process.env.AI_LIMIT_PROJECT_DIRECTOR, DEFAULT_LIMITS.project_director),
    architect: parseLimitOverride(process.env.AI_LIMIT_ARCHITECT, DEFAULT_LIMITS.architect),
    architectural_draftsman: parseLimitOverride(process.env.AI_LIMIT_ARCHITECTURAL_DRAFTSMAN, DEFAULT_LIMITS.architectural_draftsman),
    architectural_bim_modeler: parseLimitOverride(process.env.AI_LIMIT_ARCHITECTURAL_BIM_MODELER, DEFAULT_LIMITS.architectural_bim_modeler),
    civil_engineer: parseLimitOverride(process.env.AI_LIMIT_CIVIL_ENGINEER, DEFAULT_LIMITS.civil_engineer),
    structural_engineer: parseLimitOverride(process.env.AI_LIMIT_STRUCTURAL_ENGINEER, DEFAULT_LIMITS.structural_engineer),
    geotechnical_engineer: parseLimitOverride(process.env.AI_LIMIT_GEOTECHNICAL_ENGINEER, DEFAULT_LIMITS.geotechnical_engineer),
    land_surveyor: parseLimitOverride(process.env.AI_LIMIT_LAND_SURVEYOR, DEFAULT_LIMITS.land_surveyor),
    civil_draftsman: parseLimitOverride(process.env.AI_LIMIT_CIVIL_DRAFTSMAN, DEFAULT_LIMITS.civil_draftsman),
    civil_bim_modeler: parseLimitOverride(process.env.AI_LIMIT_CIVIL_BIM_MODELER, DEFAULT_LIMITS.civil_bim_modeler),
    mechanical_engineer: parseLimitOverride(process.env.AI_LIMIT_MECHANICAL_ENGINEER, DEFAULT_LIMITS.mechanical_engineer),
    electrical_engineer: parseLimitOverride(process.env.AI_LIMIT_ELECTRICAL_ENGINEER, DEFAULT_LIMITS.electrical_engineer),
    plumbing_engineer: parseLimitOverride(process.env.AI_LIMIT_PLUMBING_ENGINEER, DEFAULT_LIMITS.plumbing_engineer),
    fire_fighting_engineer: parseLimitOverride(process.env.AI_LIMIT_FIRE_FIGHTING_ENGINEER, DEFAULT_LIMITS.fire_fighting_engineer),
    mep_coordinator: parseLimitOverride(process.env.AI_LIMIT_MEP_COORDINATOR, DEFAULT_LIMITS.mep_coordinator),
    mep_draftsman: parseLimitOverride(process.env.AI_LIMIT_MEP_DRAFTSMAN, DEFAULT_LIMITS.mep_draftsman),
    mep_bim_modeler: parseLimitOverride(process.env.AI_LIMIT_MEP_BIM_MODELER, DEFAULT_LIMITS.mep_bim_modeler),
    technical_manager: parseLimitOverride(process.env.AI_LIMIT_TECHNICAL_MANAGER, DEFAULT_LIMITS.technical_manager),
    bim_coordinator: parseLimitOverride(process.env.AI_LIMIT_BIM_COORDINATOR, DEFAULT_LIMITS.bim_coordinator),
    materials_engineer: parseLimitOverride(process.env.AI_LIMIT_MATERIALS_ENGINEER, DEFAULT_LIMITS.materials_engineer),
    qaqc_engineer: parseLimitOverride(process.env.AI_LIMIT_QAQC_ENGINEER, DEFAULT_LIMITS.qaqc_engineer),
    qaqc_inspector: parseLimitOverride(process.env.AI_LIMIT_QAQC_INSPECTOR, DEFAULT_LIMITS.qaqc_inspector),
    civil_operations_manager: parseLimitOverride(process.env.AI_LIMIT_CIVIL_OPERATIONS_MANAGER, DEFAULT_LIMITS.civil_operations_manager),
    mep_operations_manager: parseLimitOverride(process.env.AI_LIMIT_MEP_OPERATIONS_MANAGER, DEFAULT_LIMITS.mep_operations_manager),
    mep_general_manager: parseLimitOverride(process.env.AI_LIMIT_MEP_GENERAL_MANAGER, DEFAULT_LIMITS.mep_general_manager),
    it_manager: parseLimitOverride(process.env.AI_LIMIT_IT_MANAGER, DEFAULT_LIMITS.it_manager),
    civil_bim_coordinator: parseLimitOverride(process.env.AI_LIMIT_CIVIL_BIM_COORDINATOR, DEFAULT_LIMITS.civil_bim_coordinator),
    bim_lead: parseLimitOverride(process.env.AI_LIMIT_BIM_LEAD, DEFAULT_LIMITS.bim_lead),
    project_admin: parseLimitOverride(process.env.AI_LIMIT_PROJECT_ADMIN, DEFAULT_LIMITS.project_admin),
    noc_engineer: parseLimitOverride(process.env.AI_LIMIT_NOC_ENGINEER, DEFAULT_LIMITS.noc_engineer),
    senior_architect: parseLimitOverride(process.env.AI_LIMIT_SENIOR_ARCHITECT, DEFAULT_LIMITS.senior_architect),
    senior_civil_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_CIVIL_ENGINEER, DEFAULT_LIMITS.senior_civil_engineer),
    senior_structural_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_STRUCTURAL_ENGINEER, DEFAULT_LIMITS.senior_structural_engineer),
    senior_geotechnical_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_GEOTECHNICAL_ENGINEER, DEFAULT_LIMITS.senior_geotechnical_engineer),
    senior_mechanical_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_MECHANICAL_ENGINEER, DEFAULT_LIMITS.senior_mechanical_engineer),
    senior_electrical_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_ELECTRICAL_ENGINEER, DEFAULT_LIMITS.senior_electrical_engineer),
    senior_plumbing_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_PLUMBING_ENGINEER, DEFAULT_LIMITS.senior_plumbing_engineer),
    senior_fire_fighting_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_FIRE_FIGHTING_ENGINEER, DEFAULT_LIMITS.senior_fire_fighting_engineer),
    senior_materials_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_MATERIALS_ENGINEER, DEFAULT_LIMITS.senior_materials_engineer),
    senior_project_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_PROJECT_ENGINEER, DEFAULT_LIMITS.senior_project_engineer),
    senior_qaqc_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_QAQC_ENGINEER, DEFAULT_LIMITS.senior_qaqc_engineer),
    senior_noc_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_NOC_ENGINEER, DEFAULT_LIMITS.senior_noc_engineer),
    client_project_director: parseLimitOverride(process.env.AI_LIMIT_CLIENT_PROJECT_DIRECTOR, DEFAULT_LIMITS.client_project_director),
    client_project_manager: parseLimitOverride(process.env.AI_LIMIT_CLIENT_PROJECT_MANAGER, DEFAULT_LIMITS.client_project_manager),
    development_manager: parseLimitOverride(process.env.AI_LIMIT_DEVELOPMENT_MANAGER, DEFAULT_LIMITS.development_manager),
    senior_client_civil_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_CLIENT_CIVIL_ENGINEER, DEFAULT_LIMITS.senior_client_civil_engineer),
    client_civil_engineer: parseLimitOverride(process.env.AI_LIMIT_CLIENT_CIVIL_ENGINEER, DEFAULT_LIMITS.client_civil_engineer),
    senior_client_mep_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_CLIENT_MEP_ENGINEER, DEFAULT_LIMITS.senior_client_mep_engineer),
    client_mep_engineer: parseLimitOverride(process.env.AI_LIMIT_CLIENT_MEP_ENGINEER, DEFAULT_LIMITS.client_mep_engineer),
    client_contracts_manager: parseLimitOverride(process.env.AI_LIMIT_CLIENT_CONTRACTS_MANAGER, DEFAULT_LIMITS.client_contracts_manager),
    client_document_controller: parseLimitOverride(process.env.AI_LIMIT_CLIENT_DOCUMENT_CONTROLLER, DEFAULT_LIMITS.client_document_controller),
    client_facility_manager: parseLimitOverride(process.env.AI_LIMIT_CLIENT_FACILITY_MANAGER, DEFAULT_LIMITS.client_facility_manager),
    pmc_project_director: parseLimitOverride(process.env.AI_LIMIT_PMC_PROJECT_DIRECTOR, DEFAULT_LIMITS.pmc_project_director),
    pmc_project_manager: parseLimitOverride(process.env.AI_LIMIT_PMC_PROJECT_MANAGER, DEFAULT_LIMITS.pmc_project_manager),
    senior_pmc_civil_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_PMC_CIVIL_ENGINEER, DEFAULT_LIMITS.senior_pmc_civil_engineer),
    pmc_civil_engineer: parseLimitOverride(process.env.AI_LIMIT_PMC_CIVIL_ENGINEER, DEFAULT_LIMITS.pmc_civil_engineer),
    senior_pmc_mep_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_PMC_MEP_ENGINEER, DEFAULT_LIMITS.senior_pmc_mep_engineer),
    pmc_mep_engineer: parseLimitOverride(process.env.AI_LIMIT_PMC_MEP_ENGINEER, DEFAULT_LIMITS.pmc_mep_engineer),
    senior_pmc_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_PMC_PLANNING_ENGINEER, DEFAULT_LIMITS.senior_pmc_planning_engineer),
    pmc_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_PMC_PLANNING_ENGINEER, DEFAULT_LIMITS.pmc_planning_engineer),
    senior_pmc_qaqc_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_PMC_QAQC_ENGINEER, DEFAULT_LIMITS.senior_pmc_qaqc_engineer),
    pmc_qaqc_engineer: parseLimitOverride(process.env.AI_LIMIT_PMC_QAQC_ENGINEER, DEFAULT_LIMITS.pmc_qaqc_engineer),
    pmc_cost_manager: parseLimitOverride(process.env.AI_LIMIT_PMC_COST_MANAGER, DEFAULT_LIMITS.pmc_cost_manager),
    pmc_contracts_manager: parseLimitOverride(process.env.AI_LIMIT_PMC_CONTRACTS_MANAGER, DEFAULT_LIMITS.pmc_contracts_manager),
    pmc_hse_manager: parseLimitOverride(process.env.AI_LIMIT_PMC_HSE_MANAGER, DEFAULT_LIMITS.pmc_hse_manager),
    pmc_document_controller: parseLimitOverride(process.env.AI_LIMIT_PMC_DOCUMENT_CONTROLLER, DEFAULT_LIMITS.pmc_document_controller),
    ldc_design_director: parseLimitOverride(process.env.AI_LIMIT_LDC_DESIGN_DIRECTOR, DEFAULT_LIMITS.ldc_design_director),
    ldc_design_manager: parseLimitOverride(process.env.AI_LIMIT_LDC_DESIGN_MANAGER, DEFAULT_LIMITS.ldc_design_manager),
    senior_ldc_architect: parseLimitOverride(process.env.AI_LIMIT_SENIOR_LDC_ARCHITECT, DEFAULT_LIMITS.senior_ldc_architect),
    ldc_architect: parseLimitOverride(process.env.AI_LIMIT_LDC_ARCHITECT, DEFAULT_LIMITS.ldc_architect),
    senior_ldc_structural_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_LDC_STRUCTURAL_ENGINEER, DEFAULT_LIMITS.senior_ldc_structural_engineer),
    ldc_structural_engineer: parseLimitOverride(process.env.AI_LIMIT_LDC_STRUCTURAL_ENGINEER, DEFAULT_LIMITS.ldc_structural_engineer),
    senior_ldc_mechanical_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_LDC_MECHANICAL_ENGINEER, DEFAULT_LIMITS.senior_ldc_mechanical_engineer),
    ldc_mechanical_engineer: parseLimitOverride(process.env.AI_LIMIT_LDC_MECHANICAL_ENGINEER, DEFAULT_LIMITS.ldc_mechanical_engineer),
    senior_ldc_electrical_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_LDC_ELECTRICAL_ENGINEER, DEFAULT_LIMITS.senior_ldc_electrical_engineer),
    ldc_electrical_engineer: parseLimitOverride(process.env.AI_LIMIT_LDC_ELECTRICAL_ENGINEER, DEFAULT_LIMITS.ldc_electrical_engineer),
    ldc_bim_manager: parseLimitOverride(process.env.AI_LIMIT_LDC_BIM_MANAGER, DEFAULT_LIMITS.ldc_bim_manager),
    ldc_document_controller: parseLimitOverride(process.env.AI_LIMIT_LDC_DOCUMENT_CONTROLLER, DEFAULT_LIMITS.ldc_document_controller),
    planning_manager: parseLimitOverride(process.env.AI_LIMIT_PLANNING_MANAGER, DEFAULT_LIMITS.planning_manager),
    senior_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_PLANNING_ENGINEER, DEFAULT_LIMITS.senior_planning_engineer),
    planning_engineer: parseLimitOverride(process.env.AI_LIMIT_PLANNING_ENGINEER, DEFAULT_LIMITS.planning_engineer),
    client_planning_manager: parseLimitOverride(process.env.AI_LIMIT_CLIENT_PLANNING_MANAGER, DEFAULT_LIMITS.client_planning_manager),
    senior_client_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_CLIENT_PLANNING_ENGINEER, DEFAULT_LIMITS.senior_client_planning_engineer),
    client_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_CLIENT_PLANNING_ENGINEER, DEFAULT_LIMITS.client_planning_engineer),
    pmc_planning_manager: parseLimitOverride(process.env.AI_LIMIT_PMC_PLANNING_MANAGER, DEFAULT_LIMITS.pmc_planning_manager),
    ldc_planning_manager: parseLimitOverride(process.env.AI_LIMIT_LDC_PLANNING_MANAGER, DEFAULT_LIMITS.ldc_planning_manager),
    senior_ldc_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_LDC_PLANNING_ENGINEER, DEFAULT_LIMITS.senior_ldc_planning_engineer),
    ldc_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_LDC_PLANNING_ENGINEER, DEFAULT_LIMITS.ldc_planning_engineer),
    senior_resident_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_RESIDENT_ENGINEER, DEFAULT_LIMITS.senior_resident_engineer),
    resident_engineer: parseLimitOverride(process.env.AI_LIMIT_RESIDENT_ENGINEER, DEFAULT_LIMITS.resident_engineer),
    senior_supervision_civil_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_SUPERVISION_CIVIL_ENGINEER, DEFAULT_LIMITS.senior_supervision_civil_engineer),
    supervision_civil_engineer: parseLimitOverride(process.env.AI_LIMIT_SUPERVISION_CIVIL_ENGINEER, DEFAULT_LIMITS.supervision_civil_engineer),
    senior_supervision_mechanical_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_SUPERVISION_MECHANICAL_ENGINEER, DEFAULT_LIMITS.senior_supervision_mechanical_engineer),
    supervision_mechanical_engineer: parseLimitOverride(process.env.AI_LIMIT_SUPERVISION_MECHANICAL_ENGINEER, DEFAULT_LIMITS.supervision_mechanical_engineer),
    senior_supervision_electrical_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_SUPERVISION_ELECTRICAL_ENGINEER, DEFAULT_LIMITS.senior_supervision_electrical_engineer),
    supervision_electrical_engineer: parseLimitOverride(process.env.AI_LIMIT_SUPERVISION_ELECTRICAL_ENGINEER, DEFAULT_LIMITS.supervision_electrical_engineer),
    supervision_planning_manager: parseLimitOverride(process.env.AI_LIMIT_SUPERVISION_PLANNING_MANAGER, DEFAULT_LIMITS.supervision_planning_manager),
    senior_supervision_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_SUPERVISION_PLANNING_ENGINEER, DEFAULT_LIMITS.senior_supervision_planning_engineer),
    supervision_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_SUPERVISION_PLANNING_ENGINEER, DEFAULT_LIMITS.supervision_planning_engineer),
    senior_supervision_qaqc_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_SUPERVISION_QAQC_ENGINEER, DEFAULT_LIMITS.senior_supervision_qaqc_engineer),
    supervision_qaqc_engineer: parseLimitOverride(process.env.AI_LIMIT_SUPERVISION_QAQC_ENGINEER, DEFAULT_LIMITS.supervision_qaqc_engineer),
    senior_supervision_sustainability_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_SUPERVISION_SUSTAINABILITY_ENGINEER, DEFAULT_LIMITS.senior_supervision_sustainability_engineer),
    supervision_sustainability_engineer: parseLimitOverride(process.env.AI_LIMIT_SUPERVISION_SUSTAINABILITY_ENGINEER, DEFAULT_LIMITS.supervision_sustainability_engineer),
    civil_site_inspector: parseLimitOverride(process.env.AI_LIMIT_CIVIL_SITE_INSPECTOR, DEFAULT_LIMITS.civil_site_inspector),
    mep_site_inspector: parseLimitOverride(process.env.AI_LIMIT_MEP_SITE_INSPECTOR, DEFAULT_LIMITS.mep_site_inspector),
    supervision_hse_officer: parseLimitOverride(process.env.AI_LIMIT_SUPERVISION_HSE_OFFICER, DEFAULT_LIMITS.supervision_hse_officer),
    supervision_document_controller: parseLimitOverride(process.env.AI_LIMIT_SUPERVISION_DOCUMENT_CONTROLLER, DEFAULT_LIMITS.supervision_document_controller),
    senior_sustainability_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_SUSTAINABILITY_ENGINEER, DEFAULT_LIMITS.senior_sustainability_engineer),
    sustainability_engineer: parseLimitOverride(process.env.AI_LIMIT_SUSTAINABILITY_ENGINEER, DEFAULT_LIMITS.sustainability_engineer),
    senior_ldc_sustainability_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_LDC_SUSTAINABILITY_ENGINEER, DEFAULT_LIMITS.senior_ldc_sustainability_engineer),
    ldc_sustainability_engineer: parseLimitOverride(process.env.AI_LIMIT_LDC_SUSTAINABILITY_ENGINEER, DEFAULT_LIMITS.ldc_sustainability_engineer),
    tp_design_manager: parseLimitOverride(process.env.AI_LIMIT_TP_DESIGN_MANAGER, DEFAULT_LIMITS.tp_design_manager),
    senior_tp_structural_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_TP_STRUCTURAL_ENGINEER, DEFAULT_LIMITS.senior_tp_structural_engineer),
    cost_consultant_director: parseLimitOverride(process.env.AI_LIMIT_COST_CONSULTANT_DIRECTOR, DEFAULT_LIMITS.cost_consultant_director),
    cost_manager: parseLimitOverride(process.env.AI_LIMIT_COST_MANAGER, DEFAULT_LIMITS.cost_manager),
    senior_quantity_surveyor: parseLimitOverride(process.env.AI_LIMIT_SENIOR_QUANTITY_SURVEYOR, DEFAULT_LIMITS.senior_quantity_surveyor),
    quantity_surveyor: parseLimitOverride(process.env.AI_LIMIT_QUANTITY_SURVEYOR, DEFAULT_LIMITS.quantity_surveyor),
    cost_consultant_planning_manager: parseLimitOverride(process.env.AI_LIMIT_COST_CONSULTANT_PLANNING_MANAGER, DEFAULT_LIMITS.cost_consultant_planning_manager),
    senior_cost_consultant_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_SENIOR_COST_CONSULTANT_PLANNING_ENGINEER, DEFAULT_LIMITS.senior_cost_consultant_planning_engineer),
    cost_consultant_planning_engineer: parseLimitOverride(process.env.AI_LIMIT_COST_CONSULTANT_PLANNING_ENGINEER, DEFAULT_LIMITS.cost_consultant_planning_engineer),
    cost_consultant_document_controller: parseLimitOverride(process.env.AI_LIMIT_COST_CONSULTANT_DOCUMENT_CONTROLLER, DEFAULT_LIMITS.cost_consultant_document_controller),
    default:               parseLimitOverride(process.env.AI_LIMIT_DEFAULT, DEFAULT_LIMITS.default),
  } satisfies Record<CompanyRole | 'default', AiRoleLimit>,

  maxConversationTurns: parseInt(process.env.AI_MAX_CONVERSATION_TURNS ?? '6', 10),
  maxQuestionLength: parseInt(process.env.AI_MAX_QUESTION_LENGTH ?? '2000', 10),
}));
