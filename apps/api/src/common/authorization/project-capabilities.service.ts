import { Injectable } from '@nestjs/common';
import {
  PROJECT_CAPABILITIES, QUANTITY_EDITOR_ROLES, accessAllows, isRoleRefused, type AuthenticatedUser, type CompanyRole, type OrgAction, type OrgModule, type ProjectCapabilities,
  type ProjectCapability, type ProjectPermission,
} from '@engineeringos/types';
import { apiUrl } from '../../config/api-prefix';
import { restrictedRoleMayWrite } from '../guards/site-role-restriction.guard';
import { sectionSevenBlocksWrite } from '../guards/section-seven-view-only.guard';
import { ExternalAccessService } from './external-access.service';
import { OrgCategoryPermissionService } from './org-category-permission.service';
import { ProjectAuthorizationService } from './project-authorization.service';
import { SiteRoleService } from './site-role.service';
import { SubcontractorRfiAccessService } from './subcontractor-rfi-access.service';

interface Rule {
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** The route, below projects/:projectId/. */
  path: string;
  /** Mirrors the route's @RequireCategoryAction, when it has one. */
  category?: [OrgModule, OrgAction];
  /** Mirrors the route's permissions (its own, or the category action's fallbacks): any one is enough. */
  permissions?: ProjectPermission[];
  /** Mirrors the route's @AlsoAllowCompanyRoles. */
  roles?: readonly CompanyRole[];
}

const records: ProjectPermission[] = ['manage_project_records'];

/** One row per capability, copied from the decorators on the route it stands for. roles.stack.ts holds them together. */
export const CAPABILITY_RULES: Record<ProjectCapability, Rule> = {
  issuesCreate: { method: 'POST', path: 'issues', category: ['issues', 'create'] },
  issuesEdit: { method: 'PATCH', path: 'issues/x', category: ['issues', 'edit'], permissions: ['manage_issues'] },
  snagsCreate: { method: 'POST', path: 'snag-items', category: ['issues_snags', 'create'] },
  snagsEdit: { method: 'PATCH', path: 'snag-items/x', category: ['issues_snags', 'edit'], permissions: records },
  snagsVerify: { method: 'POST', path: 'snag-items/x/verify', category: ['issues_snags', 'approve'], permissions: ['manage_project_records', 'verify_snag_items'] },
  snagsDelete: { method: 'DELETE', path: 'snag-items/x', permissions: records },
  rfisCreate: { method: 'POST', path: 'rfis', category: ['rfis', 'create'] },
  rfisEdit: { method: 'PATCH', path: 'rfis/x', category: ['rfis', 'edit'], permissions: records },
  rfisRespond: { method: 'POST', path: 'rfis/x/respond', category: ['rfis', 'approve'], permissions: ['manage_rfis'] },
  rfisReview: { method: 'POST', path: 'rfis/x/decide-review', category: ['rfis', 'approve'], permissions: ['manage_rfis', 'approve_rfis'] },
  rfisClose: { method: 'POST', path: 'rfis/x/close', category: ['rfis', 'close'], permissions: ['manage_rfis'] },
  rfisAttach: { method: 'POST', path: 'rfis/x/attachments', permissions: ['manage_project_records', 'raise_rfis'] },
  rfisDelete: { method: 'DELETE', path: 'rfis/x', permissions: records },
  rfisLetter: { method: 'PUT', path: 'rfis/x/letter', permissions: ['manage_project_records', 'manage_rfis'] },
  // Who may raise, answer or confirm each record type is in qaqc-roles.ts; this is only the site restriction.
  qaqcWrite: { method: 'POST', path: 'qaqc' },
  bimCreate: { method: 'POST', path: 'bim/models', category: ['bim', 'create'], permissions: records },
  bimEdit: { method: 'PATCH', path: 'bim/models/x/context', category: ['bim', 'edit'], permissions: records },
  bimDelete: { method: 'DELETE', path: 'bim/models/x', permissions: records },
  capturesCreate: { method: 'POST', path: 'captures', category: ['issues_snags', 'create'], permissions: records },
  capturesManage: { method: 'PATCH', path: 'captures/x', permissions: records },
  alignReality: { method: 'PUT', path: 'reality/registrations', category: ['bim', 'edit'], permissions: records },
  floorPlansCreate: { method: 'POST', path: 'drawings', category: ['drawings', 'create'], permissions: records },
  floorPlansEdit: { method: 'POST', path: 'drawings/x/pins', category: ['drawings', 'edit'], permissions: records },
  floorPlansDelete: { method: 'DELETE', path: 'drawings/x', permissions: records },
  qaqcRespond: { method: 'POST', path: 'qaqc/x/respond' },
  snagsContribute: { method: 'POST', path: 'snag-items/x/activities' },
  rfisComment: { method: 'POST', path: 'rfis/x/comments' },
  emailSend: { method: 'POST', path: 'emails' },
  rfisRemind: { method: 'POST', path: 'rfis/x/remind-drawing-update', permissions: ['manage_rfis'] },
  teamManage: { method: 'PUT', path: 'organizations/x', permissions: ['manage_team'] },
  riskManage: { method: 'POST', path: 'risk/recalculate', permissions: records },
  riskExport: { method: 'POST', path: 'risk/pdf' },
  reportsShare: { method: 'POST', path: 'progress-reports/shares', permissions: records },
  nexusManage: { method: 'POST', path: 'nexus/schedules', permissions: records },
  nexusQuantities: { method: 'POST', path: 'nexus/boq', permissions: records, roles: QUANTITY_EDITOR_ROLES },
};

/** All a subcontractor may be offered; SubcontractorRfiAccessGuard refuses the rest whatever the rules above say. */
const SUBCONTRACTOR_MAY: ReadonlySet<ProjectCapability> = new Set(['issuesCreate', 'issuesEdit', 'rfisCreate', 'rfisAttach', 'rfisComment']);

@Injectable()
export class ProjectCapabilitiesService {
  constructor(
    private readonly siteRole: SiteRoleService,
    private readonly orgPerm: OrgCategoryPermissionService,
    private readonly projectAuth: ProjectAuthorizationService,
    private readonly subcontractorAccess: SubcontractorRfiAccessService,
    private readonly external: ExternalAccessService,
  ) {}

  async forProject(user: AuthenticatedUser, projectId: string): Promise<ProjectCapabilities> {
    const restricted = await this.siteRole.isRestricted(user, projectId);
    const subcontractor = await this.subcontractorAccess.isSubcontractor(user, projectId);
    const outside = await this.external.forUser(user, projectId);
    // Several rules ask the same question; ask the database once.
    const asked = new Map<string, Promise<boolean>>();
    const once = (key: string, ask: () => Promise<boolean>) => asked.get(key) ?? asked.set(key, ask()).get(key)!;

    const allowed = async ({ method, path, category, permissions, roles }: Rule): Promise<boolean> => {
      const url = apiUrl(`/projects/${projectId}/${path}`);
      if (restricted && !restrictedRoleMayWrite(user.companyRole, method, url)) return false;
      if (sectionSevenBlocksWrite(user.companyRole, url)) return false;
      if ((!category && !permissions) || roles?.includes(user.companyRole)) return true;
      if (category && await once(category.join(':'), () => this.orgPerm.canPerformAction(user, projectId, ...category))) return true;
      for (const p of permissions ?? []) {
        if (await once(p, () => this.projectAuth.hasProjectPermission(user, projectId, p))) return true;
      }
      return false;
    };

    const result = {} as ProjectCapabilities;
    for (const name of PROJECT_CAPABILITIES) result[name] = !isRoleRefused(user.companyRole, name) && (!subcontractor || SUBCONTRACTOR_MAY.has(name)) && (!outside || accessAllows(outside.modules, CAPABILITY_RULES[name].method, CAPABILITY_RULES[name].path)) && await allowed(CAPABILITY_RULES[name]);
    return result;
  }
}
