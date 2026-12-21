import { isPlausibleRevision } from './title-block-extractor';

// Used ONLY when the drawing itself shows no revision (the title block gave none, or reading it
// failed). Many issued files carry the revision in their name: "M19-...-SD-05729(00)PDF-DOOR.pdf",
// "A-101_RevB.pdf", "S-200 Rev 03.pdf". The result is a hint for a reviewer, never a confirmed value:
// the importer marks the drawing NEEDS_REVIEW whenever it comes from here.
//
// Deliberately narrow, so ordinary names are not misread:
//  - an explicit "Rev"/"Revision" label followed by a 1-3 character value, or
//  - a bracketed 1-3 character token stuck directly to the preceding text "05729(00)", and not a
//    Windows copy marker such as "drawing (1).pdf" (a space before the bracket, at the end of the name).
const LABELLED = /(?:^|[\s_\-.(])rev(?:ision)?[\s._\-]*(?:no\.?)?[\s._\-]*([A-Z]\d?|\d{1,3})(?=$|[\s_\-.()])/i;
const BRACKETED = /[A-Za-z0-9]\(\s*(\d{2,3}|[A-Z]\d{0,2})\s*\)/;

export function revisionFromFilename(filename: string): string | null {
  const name = filename.replace(/^.*[\\/]/, '').replace(/\.[A-Za-z0-9]{2,4}$/, '');
  const labelled = LABELLED.exec(name);
  if (labelled && isPlausibleRevision(labelled[1])) return labelled[1].toUpperCase();
  const bracketed = BRACKETED.exec(name);
  if (bracketed && isPlausibleRevision(bracketed[1])) return bracketed[1].toUpperCase();
  return null;
}
