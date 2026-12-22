export type DocType = 'drawing' | 'specification' | 'rfi' | 'submittal' | 'transmittal' | 'inspection_record' | 'method_statement' | 'risk_assessment' | 'handover_certificate' | 'test_report' | 'ncrm' | 'other' | 'report_attachment';
export const DOC_SOURCES = ['internal', 'procore', 'aconex', 'sharepoint', 'bim360', 'manual_link'] as const;
export type DocSource = typeof DOC_SOURCES[number];

export interface Document {
  id: string;
  companyId: string;
  projectId: string;
  docType: DocType;
  title: string;
  documentNumber?: string;
  revision?: string;
  status?: string;
  discipline?: string;
  source: DocSource;
  externalId?: string;
  externalUrl?: string;
  storageKey?: string;
  documentDate?: string;
  receivedDate?: string;
  dueDate?: string;
  uploadedBy: string;
  createdAt: string;
  updatedAt: string;
}

/** A row of GET /projects/:id/documents: the document plus its uploader's name. */
export interface DocumentListItem extends Document {
  uploadedByName?: string;
}
