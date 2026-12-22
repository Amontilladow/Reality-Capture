import { describe, it, expect } from 'vitest';
import { acceptedTypesLabel, dropzoneAccept, isPdfName, uploadContentType } from './document-upload';

describe('document upload types', () => {
  it('Site Drawings accept PDF only; every other category adds Word, Excel and PowerPoint', () => {
    expect(Object.values(dropzoneAccept('SITE_DRAWING')).flat()).toEqual(['.pdf']);
    expect(acceptedTypesLabel('SITE_DRAWING')).toBe('PDF');
    for (const c of ['MAIN_CONTRACTOR_MATERIAL', 'SUBCONTRACTOR_MATERIAL', 'MAIN_CONTRACTOR_CALCULATION', 'SUBCONTRACTOR_CALCULATION', 'METHOD_STATEMENT'] as const) {
      expect(Object.values(dropzoneAccept(c)).flat().sort()).toEqual(['.docx', '.pdf', '.pptx', '.xlsx']);
    }
    expect(acceptedTypesLabel('METHOD_STATEMENT')).toBe('PDF, Word, Excel or PowerPoint');
  });
  it('an unknown or missing category behaves as Site Drawings', () => {
    expect(Object.values(dropzoneAccept(undefined)).flat()).toEqual(['.pdf']);
  });
  it('picks the content type and PDF-ness from the name', () => {
    expect(uploadContentType('a.DOCX')).toContain('wordprocessingml');
    expect(uploadContentType('x.pdf')).toBe('application/pdf');
    expect(isPdfName('k/abc.pdf')).toBe(true);
    expect(isPdfName('k/abc.docx')).toBe(false);
    expect(isPdfName(undefined)).toBe(true);
  });
});
