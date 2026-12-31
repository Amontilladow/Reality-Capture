// Pins how each record module gates DELETE today, and which edit-type RFI routes are still on
// @RequireProjectPermission, so the differences are deliberate and visible rather than drift. None of these can be
// moved to one shared style without changing who may use the route (see docs/ROLE_PERMISSION_MATRIX.md section 6):
// a change here is a permission change and needs the owner's decision, not a refactor. Same reflection-based
// convention as phase6-authorization-regression.spec.ts: reads the real route metadata, no server or database.
import 'reflect-metadata';
import { PROJECT_PERMISSION_KEY } from '../../decorators/require-project-permission.decorator';
import { CATEGORY_ACTION_KEY } from '../../decorators/require-category-action.decorator';
import { EXACT_ROLES_KEY } from '../../decorators/require-exact-roles.decorator';
import { ROLES_KEY } from '../../decorators/roles.decorator';
import { RfisController } from '../../../modules/rfis/rfis.controller';
import { SnaggingController } from '../../../modules/snagging/snagging.controller';
import { QaInspectionsController } from '../../../modules/qa-inspections/qa-inspections.controller';
import { SubmittalsController } from '../../../modules/submittals/submittals.controller';
import { TransmittalsController } from '../../../modules/transmittals/transmittals.controller';
import { QaqcController } from '../../../modules/qaqc/qaqc.controller';
import { IssuesController } from '../../../modules/issues/issues.controller';
import { SiteDrawingsController } from '../../../modules/site-drawings/site-drawings.controller';

type Ctor = { prototype: object; name: string };
const handler = (c: Ctor, m: string) => {
  const d = Object.getOwnPropertyDescriptor(c.prototype, m);
  if (!d) throw new Error(`${c.name}.${m} does not exist`);
  return d.value as () => unknown;
};
const gatesOf = (c: Ctor, m: string) => ({
  projectPermission: Reflect.getMetadata(PROJECT_PERMISSION_KEY, handler(c, m)),
  categoryAction: Reflect.getMetadata(CATEGORY_ACTION_KEY, handler(c, m)),
  exactRoles: Reflect.getMetadata(EXACT_ROLES_KEY, handler(c, m)),
  roles: Reflect.getMetadata(ROLES_KEY, handler(c, m)),
});
const only = (g: Partial<ReturnType<typeof gatesOf>>) => ({
  projectPermission: undefined, categoryAction: undefined, exactRoles: undefined, roles: undefined, ...g,
});

describe('record DELETE gates', () => {
  // The prevailing style: super_admin, the project's project_lead, or a manage_project_records grant.
  const PREVAILING: [string, string, Ctor][] = [RfisController, SnaggingController, QaInspectionsController, SubmittalsController, TransmittalsController]
    .flatMap((c): [string, string, Ctor][] => [[c.name, 'delete', c], [c.name, 'bulkDelete', c]]);
  it.each(PREVAILING)('%s.%s: @RequireProjectPermission(manage_project_records)', (_name, m, c) => {
    expect(gatesOf(c, m)).toEqual(only({ projectPermission: ['manage_project_records'] }));
  });

  // Narrower and different: company_admin and super_admin by role, no project_lead, no grant.
  it.each(['delete', 'bulkDelete'])('QaqcController.%s: @RequireExactRoles(company_admin, super_admin)', (m) => {
    expect(gatesOf(QaqcController, m)).toEqual(only({ exactRoles: ['company_admin', 'super_admin'] }));
  });

  // Creator or engineering_manager weight, per issue, in IssuesService.delete(): depends on the record.
  it.each(['delete', 'bulkDelete'])('IssuesController.%s: no route gate (IssuesService checks creator or role weight)', (m) => {
    expect(gatesOf(IssuesController, m)).toEqual(only({}));
  });

  // Technical Coordinator by role OR manage_project_records, in assertCanDeleteDrawings(): an OR decorators can't express.
  it.each(['deleteDrawing', 'bulkDeleteDrawings'])('SiteDrawingsController.%s: no route gate (assertCanDeleteDrawings in the handler)', (m) => {
    expect(gatesOf(SiteDrawingsController, m)).toEqual(only({}));
  });
});

describe('RFI edit-type routes still on @RequireProjectPermission', () => {
  // Notice letters take manage_rfis too since the owner gave the engineering team and document control full RFI
  // access (31 Dec 2026); still not on the category gate, which would also admit the Construction Team.
  it.each(['upsertNoticeLetter', 'shareNoticeLetter'])('RfisController.%s: manage_project_records or manage_rfis', (m) => {
    expect(gatesOf(RfisController, m)).toEqual(only({ projectPermission: ['manage_project_records', 'manage_rfis'] }));
  });

  it.each(['getAttachmentUploadUrl', 'addAttachment', 'deleteAttachment'])('RfisController.%s: manage_project_records or raise_rfis', (m) => {
    expect(gatesOf(RfisController, m)).toEqual(only({ projectPermission: ['manage_project_records', 'raise_rfis'] }));
  });

  it('RfisController.remindDrawingUpdate: manage_rfis only', () => {
    expect(gatesOf(RfisController, 'remindDrawingUpdate')).toEqual(only({ projectPermission: ['manage_rfis'] }));
  });

  it('RfisController.update (the general field edit) is already on the category gate', () => {
    expect(gatesOf(RfisController, 'update')).toEqual(only({
      categoryAction: { module: 'rfis', action: 'edit', fallbackPermissions: ['manage_project_records'] },
    }));
  });
});
