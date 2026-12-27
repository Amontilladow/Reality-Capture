// Query filters each list endpoint reads, on top of PaginationQuery (page,
// perPage, sortBy, sortOrder, search). One definition per list, shared by the
// API controller, its service and the web client. The API reads them with
// @ListQuery(), which turns page/perPage into numbers and the named flags into
// booleans and passes every other parameter through as text.
import type { PaginationQuery } from './api.types';
import type { QaqcRecordType } from './qaqc-roles';

/** GET /projects/:projectId/issues. overdue, myIssues and openOnly arrive as booleans. */
export interface IssueListFilters {
  status?: string;
  priority?: string;
  issueType?: string;
  assignedTo?: string;
  locationId?: string;
  elementId?: string;
  buildingId?: string;
  levelId?: string;
  discipline?: string;
  dateFrom?: string;
  dateTo?: string;
  overdue?: boolean;
  myIssues?: boolean;
  openOnly?: boolean;
}
export type IssueListQuery = PaginationQuery & IssueListFilters;

/** GET /projects/:projectId/rfis. */
export interface RfiListFilters {
  status?: string;
  priority?: string;
  discipline?: string;
  costImpactLevel?: string;
  timeImpactLevel?: string;
  assignedTo?: string;
  dateFrom?: string;
  dateTo?: string;
  // "Main Contractor's RFIs" (everything except subcontractor-raised) vs
  // "Subcontractor's RFIs" (only subcontractor-raised): RfisPage's two
  // windows. Omitted = unfiltered.
  view?: 'main' | 'subcontractor';
  origin?: string;
}
export type RfiListQuery = PaginationQuery & RfiListFilters;

/** GET /projects/:projectId/qaqc. recordType is passed through as sent (not validated). */
export interface QaqcListFilters {
  recordType?: QaqcRecordType;
  status?: string;
  priority?: string;
  discipline?: string;
  assignedTo?: string;
}
export type QaqcListQuery = PaginationQuery & QaqcListFilters;

/** GET /projects/:projectId/submittals. */
export interface SubmittalListFilters {
  status?: string;
  priority?: string;
}
export type SubmittalListQuery = PaginationQuery & SubmittalListFilters;

/** GET /projects/:projectId/transmittals. */
export interface TransmittalListFilters {
  status?: string;
  purpose?: string;
}
export type TransmittalListQuery = PaginationQuery & TransmittalListFilters;

/** GET /projects/:projectId/snag-items. */
export interface SnagListFilters {
  status?: string;
  priority?: string;
}
export type SnagListQuery = PaginationQuery & SnagListFilters;
