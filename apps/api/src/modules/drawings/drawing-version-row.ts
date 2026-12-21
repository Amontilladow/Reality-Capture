// One row of a project's drawing upload history, oldest first (DrawingsService.getRevisionActivity).
export interface DrawingVersionRow {
  id: string;
  drawingNumber: string | null;
  title: string | null;
  revision: string | null;
  createdAt: Date | string;
  levelName: string | null;
}
