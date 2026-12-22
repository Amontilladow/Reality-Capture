import { workflowStatusLabel } from '../site-drawing-workflow';
import type { DocumentCategory, SiteDrawingWorkflowStatus } from '@engineeringos/types';

// Wording for drawing-change notifications. Pure functions: no I/O, fully unit-tested.
// The link is always the application deep link; the user signs in and passes the normal project and
// drawing authorisation before anything is shown. Storage keys and signed file URLs never appear here.

export interface DrawingEventView {
  eventType: 'drawing_created' | 'revision_changed' | 'historical_revision_added' | 'workflow_status_changed' | 'classification_changed';
  drawingId: string; drawingNumber: string; drawingTitle: string | null;
  fromRevision: string | null; toRevision: string | null;
  fromStatus: string | null; toStatus: string | null;
  fromClassification: string | null; toClassification: string | null;
  sourceProvider: string | null; actorName: string | null; occurredAt: Date | string;
  // Projects Documents Hub: the wording follows the category; missing = Site Drawing (every existing event).
  documentCategory?: DocumentCategory | null;
}

// What one document of each category is called in a sentence.
const NOUN: Record<DocumentCategory, string> = {
  SITE_DRAWING: 'drawing',
  MAIN_CONTRACTOR_MATERIAL: 'main contractor material',
  SUBCONTRACTOR_MATERIAL: 'subcontractor material',
  MAIN_CONTRACTOR_CALCULATION: 'main contractor calculation',
  SUBCONTRACTOR_CALCULATION: 'subcontractor calculation',
  METHOD_STATEMENT: 'method statement',
};
export const documentNoun = (c?: DocumentCategory | null): string => NOUN[c ?? 'SITE_DRAWING'] ?? 'drawing';
const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

const statusText = (s: string | null) => (s ? workflowStatusLabel(s as SiteDrawingWorkflowStatus) : 'none');
const CLASSIFICATION: Record<string, string> = { CONSTRUCTION: 'Construction', FINAL: 'Final', AS_BUILT: 'As built' };
const classText = (c: string | null) => (c ? (CLASSIFICATION[c] ?? c) : 'none');
const PROVIDER: Record<string, string> = { internal: 'manual upload', procore: 'Procore', aconex: 'Aconex', sharepoint: 'SharePoint', bim360: 'BIM 360', manual_link: 'linked source' };

export function drawingLink(frontendUrl: string, projectId: string, drawingId?: string, documentCategory?: DocumentCategory | null): string {
  const base = frontendUrl.replace(/\/+$/, '');
  // Outside Site Drawings the link also opens the document's own category tab.
  const params = [documentCategory && documentCategory !== 'SITE_DRAWING' ? `category=${documentCategory}` : '', drawingId ? `drawing=${drawingId}` : ''].filter(Boolean);
  return `${base}/projects/${projectId}/site-drawings${params.length ? `?${params.join('&')}` : ''}`;
}

function when(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

export function describeEvent(e: DrawingEventView): { headline: string; detail: string } {
  const name = `${e.drawingNumber}${e.drawingTitle ? ` (${e.drawingTitle})` : ''}`;
  const noun = documentNoun(e.documentCategory);
  const Noun = capital(noun);
  switch (e.eventType) {
    case 'drawing_created':
      return { headline: `New ${noun} ${e.drawingNumber}`, detail: `${name} was added at revision ${e.toRevision ?? 'n/a'}, status ${statusText(e.toStatus)}.` };
    case 'revision_changed':
      return {
        headline: `${Noun} ${e.drawingNumber}: revision ${e.fromRevision ?? 'none'} → ${e.toRevision ?? 'n/a'}`,
        detail: `${name}: revision ${e.toRevision ?? 'n/a'} is now current; ${e.fromRevision ?? 'the previous revision'} is superseded. Status of the new revision: ${statusText(e.toStatus)}.`,
      };
    case 'historical_revision_added':
      return {
        headline: `${Noun} ${e.drawingNumber}: earlier revision ${e.toRevision ?? 'n/a'} added to history`,
        detail: `${name}: revision ${e.toRevision ?? 'n/a'} was added to the revision history as superseded. The current revision is unchanged.`,
      };
    case 'workflow_status_changed':
      return {
        headline: `${Noun} ${e.drawingNumber}: ${statusText(e.fromStatus)} → ${statusText(e.toStatus)}`,
        detail: `${name}, revision ${e.toRevision ?? 'n/a'}: status changed from ${statusText(e.fromStatus)} to ${statusText(e.toStatus)}.`,
      };
    case 'classification_changed':
      return {
        headline: `${Noun} ${e.drawingNumber}: classification ${classText(e.fromClassification)} → ${classText(e.toClassification)}`,
        detail: `${name}, revision ${e.toRevision ?? 'n/a'}: construction classification changed from ${classText(e.fromClassification)} to ${classText(e.toClassification)}.`,
      };
  }
}

export function eventFooter(e: DrawingEventView): string {
  const parts = [when(e.occurredAt)];
  if (e.sourceProvider) parts.push(`via ${PROVIDER[e.sourceProvider] ?? e.sourceProvider}`);
  if (e.actorName) parts.push(`by ${e.actorName}`);
  return parts.join(', ');
}

export function singleEventMessage(e: DrawingEventView, projectName: string, link: string): { title: string; body: string } {
  const { headline, detail } = describeEvent(e);
  return { title: `${projectName}: ${headline}`, body: `${detail} ${eventFooter(e)}. Open: ${link}` };
}

export interface BatchSummaryInput { events: DrawingEventView[]; projectName: string; link: string; actorName: string | null }

export function batchSummaryMessage({ events, projectName, link, actorName }: BatchSummaryInput): { title: string; body: string } {
  const count = (t: DrawingEventView['eventType']) => events.filter((e) => e.eventType === t).length;
  const parts: string[] = [];
  // A batch of Site Drawings reads as drawings; any other category in it makes it documents.
  const unit = events.every((e) => !e.documentCategory || e.documentCategory === 'SITE_DRAWING') ? 'drawing' : 'document';
  if (count('drawing_created')) parts.push(`${count('drawing_created')} new ${unit}${count('drawing_created') === 1 ? '' : 's'}`);
  if (count('revision_changed')) parts.push(`${count('revision_changed')} new current revision${count('revision_changed') === 1 ? '' : 's'}`);
  if (count('historical_revision_added')) parts.push(`${count('historical_revision_added')} earlier revision${count('historical_revision_added') === 1 ? '' : 's'} added to history`);
  if (count('workflow_status_changed')) parts.push(`${count('workflow_status_changed')} status change${count('workflow_status_changed') === 1 ? '' : 's'}`);
  if (count('classification_changed')) parts.push(`${count('classification_changed')} classification change${count('classification_changed') === 1 ? '' : 's'}`);
  const distinct = [...new Set(events.map((e) => e.drawingNumber))];
  const sample = distinct.slice(0, 5).map((n) => {
    const ev = events.find((x) => x.drawingNumber === n)!;
    return ev.toRevision ? `${n} rev ${ev.toRevision}` : n;
  }).join(', ');
  const more = distinct.length > 5 ? ` and ${distinct.length - 5} more` : '';
  return {
    title: `${projectName}: ${distinct.length} ${unit}${distinct.length === 1 ? '' : 's'} updated`,
    body: `${parts.join(', ')}${actorName ? ` (by ${actorName})` : ''}. Includes: ${sample}${more}. Open the register: ${link}`,
  };
}

// WhatsApp template parameters may not contain newlines, tabs or runs of 4+ spaces, and the body is capped
// at 1024 characters; the template's own text wraps these two values.
export function toTemplateParam(text: string, max: number): string {
  const flat = text.replace(/[\r\n\t]+/g, ' | ').replace(/ {4,}/g, '   ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}
