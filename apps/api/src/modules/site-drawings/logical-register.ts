import type { Sql, TransactionSql } from 'postgres';
import { DRAWING_NUMBER_WS_PATTERN } from './drawing-number';
import { compareRevisionOrder } from './extraction/revision-order';
import type { DocumentCategory, DisciplineTab } from '@engineeringos/types';

// ══════════════════════════════════════════════════════════════════════════
// Logical drawing register (read side).
//
// Projects Documents Hub (migration 131): the register holds six document categories. A logical document is
// identified by its identity key: Site Drawings = project + normalised number (as below, unchanged); every other
// category = project + category + contractor + normalised number. Rows of different categories or different
// contractors are therefore NEVER grouped, even when their numbers match, so one contractor's document can never
// be shown as, or made history of, another's. Every reader defaults to Site Drawings only, as before.
//
// A logical drawing is identified by  project + normalised Drawing Number  and
// by nothing else; the source system (Aconex, BIM 360, ...) is provenance.
//
// Since Directive 5 every WRITE path enforces that identity, so a drawing number
// has one site_drawings row. Registers that were populated BEFORE that (migration
// 087's header records SD-05729/05730/05731 registered once per source) still hold
// several rows for one number, and migration 114 deliberately merges nothing. The
// register must nevertheless show ONE row per logical drawing, so the READ side
// groups rows by the same normalised key (no migration needed, no data changed):
//
//   * the representative row of a group is the member whose CURRENT revision is
//     newest (compareRevisionOrder; ambiguous or equal labels fall back to the
//     later revision timestamp, then the later row update);
//   * every other member's revisions are history of that one drawing, and are
//     treated as superseded for access purposes (view-only, watermarked), so a
//     stale Rev 00 that a legacy row still flags "current" is never handed out as
//     the valid drawing;
//   * nothing is deleted, merged or modified; an authorised, reviewed data
//     decision is still needed to physically merge the legacy rows.
// ══════════════════════════════════════════════════════════════════════════

export interface RegisterMember {
  id: string;
  numberKey: string;
  // category | contractor | number key. Optional so hand-built members (unit tests) group by numberKey as before.
  identityKey?: string;
  documentCategory?: DocumentCategory;
  contractorId?: string | null;
  disciplineTab?: DisciplineTab;
  drawingNumber: string;
  createdAt: Date;
  updatedAt: Date;
  discipline: string | null;
  buildingOrZone: string | null;
  floorOrLevel: string | null;
  responsibleSubcontractor: string | null;
  currentWorkflowStatus: string;
  currentIsSuperseded: boolean;
  currentRevisionId: string | null;
  currentRevisionLabel: string | null;
  currentRevisionCreatedAt: Date | null;
  searchMatch: boolean;
}

export interface LogicalDrawing {
  representative: RegisterMember;
  members: RegisterMember[];
  searchMatch: boolean;
  firstCreatedAt: Date;
}

const ts = (d: Date | null | undefined) => (d ? new Date(d).getTime() : 0);

// True when `b` should replace `a` as the group's representative.
function isNewer(a: RegisterMember, b: RegisterMember): boolean {
  if (a.currentRevisionLabel && b.currentRevisionLabel) {
    const order = compareRevisionOrder(a.currentRevisionLabel, b.currentRevisionLabel);
    if (order === 'incoming_newer') return true;
    if (order === 'incoming_older') return false;
  } else if (!a.currentRevisionLabel && b.currentRevisionLabel) {
    return true;
  } else if (a.currentRevisionLabel && !b.currentRevisionLabel) {
    return false;
  }
  const byRevision = ts(b.currentRevisionCreatedAt) - ts(a.currentRevisionCreatedAt);
  if (byRevision !== 0) return byRevision > 0;
  const byUpdate = ts(b.updatedAt) - ts(a.updatedAt);
  if (byUpdate !== 0) return byUpdate > 0;
  return b.id > a.id; // deterministic
}

export function groupLogicalDrawings(members: RegisterMember[]): LogicalDrawing[] {
  const groups = new Map<string, RegisterMember[]>();
  for (const m of members) {
    const key = m.identityKey ?? m.numberKey;
    const list = groups.get(key);
    if (list) list.push(m); else groups.set(key, [m]);
  }
  return [...groups.values()].map((list) => {
    let representative = list[0];
    for (const m of list.slice(1)) if (isNewer(representative, m)) representative = m;
    return {
      representative,
      members: list,
      searchMatch: list.some((m) => m.searchMatch),
      firstCreatedAt: new Date(Math.min(...list.map((m) => ts(m.createdAt)))),
    };
  });
}

export interface RegisterFilters {
  search?: string | null;
  discipline?: string | null;
  buildingOrZone?: string | null;
  floorOrLevel?: string | null;
  responsibleSubcontractor?: string | null;
  workflowStatus?: string | null;
  // Projects Documents Hub tab filters.
  disciplineTab?: DisciplineTab | null;
  contractorId?: string | null;
}

export function filterLogicalDrawings(groups: LogicalDrawing[], f: RegisterFilters): LogicalDrawing[] {
  return groups
    .filter((g) => (f.search ? g.searchMatch : true))
    .filter((g) => !f.discipline || g.representative.discipline === f.discipline)
    .filter((g) => !f.buildingOrZone || g.representative.buildingOrZone === f.buildingOrZone)
    .filter((g) => !f.floorOrLevel || g.representative.floorOrLevel === f.floorOrLevel)
    .filter((g) => !f.responsibleSubcontractor || g.representative.responsibleSubcontractor === f.responsibleSubcontractor)
    .filter((g) => !f.workflowStatus || g.representative.currentWorkflowStatus === f.workflowStatus)
    .filter((g) => !f.disciplineTab || g.representative.disciplineTab === f.disciplineTab)
    .filter((g) => !f.contractorId || g.representative.contractorId === f.contractorId)
    .sort((a, b) => a.representative.drawingNumber.localeCompare(b.representative.drawingNumber, 'en', { numeric: false }));
}

type Q = Sql | TransactionSql;

// Light projection of every document of one category in the project (no files, no joins beyond the current
// revision). Defaults to Site Drawings, so every existing reader (register, dashboard, packages) is unchanged;
// 'ALL' is for readers that need every category.
export async function loadRegisterMembers(
  sql: Q, projectId: string, search: string | null, category: DocumentCategory | 'ALL' = 'SITE_DRAWING',
): Promise<RegisterMember[]> {
  const rows = await (sql as TransactionSql)<RegisterMember[]>`
    SELECT d.id,
           lower(btrim(regexp_replace(d.drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g'))) AS number_key,
           (d.document_category || '|' || coalesce(d.contractor_id::text, '') || '|' || lower(btrim(regexp_replace(d.drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))) AS identity_key,
           d.document_category, d.contractor_id, site_document_discipline_tab(d.discipline, d.drawing_number) AS discipline_tab,
           d.drawing_number, d.created_at, d.updated_at, COALESCE(d.discipline, upper(substring(d.drawing_number from '(?i)(?:^|-)SD-([A-Za-z]{2,3})(?:-|$)'))) AS discipline, d.building_or_zone, d.floor_or_level,
           d.responsible_subcontractor, d.current_workflow_status, d.current_is_superseded, d.current_revision_id,
           r.revision_number AS current_revision_label, r.created_at AS current_revision_created_at,
           (${search}::text IS NULL OR d.search_vector @@ plainto_tsquery('english', ${search ?? ''})) AS search_match
    FROM site_drawings d
    LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
    WHERE d.project_id = ${projectId} AND (${category}::text = 'ALL' OR d.document_category = ${category})
  `;
  return rows;
}

export interface LogicalGroupInfo {
  memberDrawingIds: string[];
  representativeDrawingId: string;
  logicalCurrentRevisionId: string | null;
}

// The group a given drawing id belongs to, or null if the drawing does not exist in the project.
export async function resolveLogicalGroup(sql: Q, projectId: string, drawingId: string): Promise<LogicalGroupInfo | null> {
  const members = await (sql as TransactionSql)<RegisterMember[]>`
    SELECT d.id,
           lower(btrim(regexp_replace(d.drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g'))) AS number_key,
           (d.document_category || '|' || coalesce(d.contractor_id::text, '') || '|' || lower(btrim(regexp_replace(d.drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))) AS identity_key,
           d.document_category, d.contractor_id, site_document_discipline_tab(d.discipline, d.drawing_number) AS discipline_tab,
           d.drawing_number, d.created_at, d.updated_at, COALESCE(d.discipline, upper(substring(d.drawing_number from '(?i)(?:^|-)SD-([A-Za-z]{2,3})(?:-|$)'))) AS discipline, d.building_or_zone, d.floor_or_level,
           d.responsible_subcontractor, d.current_workflow_status, d.current_is_superseded, d.current_revision_id,
           r.revision_number AS current_revision_label, r.created_at AS current_revision_created_at,
           true AS search_match
    FROM site_drawings d
    LEFT JOIN site_drawing_revisions r ON r.id = d.current_revision_id
    WHERE d.project_id = ${projectId}
      AND (d.document_category || '|' || coalesce(d.contractor_id::text, '') || '|' || lower(btrim(regexp_replace(d.drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))) = (
        SELECT x.document_category || '|' || coalesce(x.contractor_id::text, '') || '|'
               || lower(btrim(regexp_replace(x.drawing_number, ${DRAWING_NUMBER_WS_PATTERN}, ' ', 'g')))
        FROM site_drawings x WHERE x.id = ${drawingId} AND x.project_id = ${projectId})
  `;
  if (members.length === 0) return null;
  const [group] = groupLogicalDrawings(members);
  return {
    memberDrawingIds: group.members.map((m) => m.id),
    representativeDrawingId: group.representative.id,
    logicalCurrentRevisionId: group.representative.currentRevisionId,
  };
}
