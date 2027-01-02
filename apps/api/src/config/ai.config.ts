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

export type AiRoleLimits = Record<CompanyRole | 'default', AiRoleLimit>;

// One entry per company role (the type makes a missing role a compile
// error) plus 'default'.
const DEFAULT_LIMITS: AiRoleLimits = {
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
  technical_coordinator: { dailyLimit: 20, perMinuteLimit: 5 },
  architectural_bim_coordinator: { dailyLimit: 20, perMinuteLimit: 5 },
  mechanical_engineer_general: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_mechanical_engineer_general: { dailyLimit: 20, perMinuteLimit: 5 },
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
  hse_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_hse_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  hse_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  hse_officer: { dailyLimit: 20, perMinuteLimit: 5 },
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
  project_quantity_surveyor: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_project_quantity_surveyor: { dailyLimit: 30, perMinuteLimit: 10 },
  quantity_surveyor: { dailyLimit: 30, perMinuteLimit: 10 },
  cost_consultant_planning_manager: { dailyLimit: 30, perMinuteLimit: 10 },
  senior_cost_consultant_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  cost_consultant_planning_engineer: { dailyLimit: 30, perMinuteLimit: 10 },
  cost_consultant_document_controller: { dailyLimit: 30, perMinuteLimit: 10 },
  sub_project_director: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_project_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_construction_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_planning_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_project_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_project_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_noc_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_noc_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_architect: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_architect: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_architectural_draftsman: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_architectural_bim_modeler: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_civil_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_civil_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_structural_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_structural_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_geotechnical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_geotechnical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_land_surveyor: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_civil_bim_coordinator: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_civil_draftsman: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_civil_bim_modeler: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_mechanical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_mechanical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_electrical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_electrical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_plumbing_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_plumbing_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_fire_fighting_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_fire_fighting_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_mep_coordinator: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_mep_draftsman: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_mep_bim_modeler: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_technical_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_bim_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_bim_lead: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_bim_coordinator: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_materials_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_materials_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_sustainability_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_sustainability_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_qa_qc_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_senior_qaqc_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_qaqc_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_qaqc_inspector: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_project_document_controller: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_project_admin: { dailyLimit: 20, perMinuteLimit: 5 },
  sub_document_control_assistant: { dailyLimit: 20, perMinuteLimit: 5 },
  supplier_account_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_supplier_technical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  supplier_technical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  supplier_planning_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_supplier_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  supplier_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  supplier_document_controller: { dailyLimit: 20, perMinuteLimit: 5 },
  tc_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_tc_mechanical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  tc_mechanical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_tc_electrical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  tc_electrical_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  tc_planning_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_tc_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  tc_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  tc_document_controller: { dailyLimit: 20, perMinuteLimit: 5 },
  lab_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_lab_materials_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  lab_materials_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  lab_technician: { dailyLimit: 20, perMinuteLimit: 5 },
  lab_planning_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_lab_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  lab_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  lab_document_controller: { dailyLimit: 20, perMinuteLimit: 5 },
  authority_inspector: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_authority_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  authority_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  hse_consultant_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_hse_consultant_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  hse_consultant_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  hse_consultant_officer: { dailyLimit: 20, perMinuteLimit: 5 },
  hse_consultant_planning_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_hse_consultant_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  hse_consultant_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  hse_consultant_document_controller: { dailyLimit: 20, perMinuteLimit: 5 },
  fm_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_fm_maintenance_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  fm_maintenance_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  fm_planning_manager: { dailyLimit: 20, perMinuteLimit: 5 },
  senior_fm_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  fm_planning_engineer: { dailyLimit: 20, perMinuteLimit: 5 },
  fm_document_controller: { dailyLimit: 20, perMinuteLimit: 5 },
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

function intFromEnv(value: string | undefined, fallback: number): number {
  const parsed = parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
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

  // Cloudflare Workers AI for Mujax (modules/mujax) and the AI assistant (modules/ai). Free allowance: 10,000 Neurons a
  // day per Cloudflare account, reset at 00:00 UTC. dailyNeurons is M4OS's own stop, kept below that so a
  // Cloudflare account on the Workers Paid plan is not billed for overage by M4OS.
  cloudflare: {
    accountId: (process.env.CLOUDFLARE_ACCOUNT_ID ?? '').trim(),
    apiToken: (process.env.CLOUDFLARE_API_TOKEN ?? '').trim(),
    model: process.env.CLOUDFLARE_AI_MODEL || '@cf/google/gemma-4-26b-a4b-it',
    dailyNeurons: intFromEnv(process.env.CLOUDFLARE_AI_DAILY_NEURONS, 9000),
  },
  // auto: Cloudflare when it is set up, then the platform provider above. platform: only that one.
  assistant: { provider: process.env.ASSISTANT_AI_PROVIDER || 'auto' },
  mujax: {
    // auto: Cloudflare, then the platform provider above. cloudflare / platform: only that one.
    // off: built-in answers only.
    provider: process.env.MUJAX_AI_PROVIDER || 'auto',
    // Cloudflare questions one person may ask per day, so nobody uses up everyone's allowance.
    dailyPerUser: intFromEnv(process.env.MUJAX_AI_DAILY_PER_USER, 50),
  },

  // Per-role daily + per-minute request limits ("INITIAL TESTING LIMITS" in
  // the spec, env-overridable as "daily,perMinute", e.g.
  // AI_LIMIT_CONSULTANT=50,15). Not meant to be the last word; an Admin UI
  // writing to a DB-backed table is the natural next step; this is the
  // minimal version that satisfies "configurable, not hard-coded throughout
  // the code" without building that UI now.
  // Each role reads AI_LIMIT_<ROLE> (e.g. AI_LIMIT_SITE_ENGINEER).
  roleLimits: Object.fromEntries(
    Object.entries(DEFAULT_LIMITS).map(([role, limit]) => [role, parseLimitOverride(process.env[`AI_LIMIT_${role.toUpperCase()}`], limit)]),
  ) as AiRoleLimits,

  maxConversationTurns: parseInt(process.env.AI_MAX_CONVERSATION_TURNS ?? '6', 10),
  maxQuestionLength: parseInt(process.env.AI_MAX_QUESTION_LENGTH ?? '2000', 10),
}));
