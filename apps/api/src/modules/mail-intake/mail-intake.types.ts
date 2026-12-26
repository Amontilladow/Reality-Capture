export const MAIL_INTAKE_TARGETS = ['rfi', 'document', 'snag'] as const;
export type MailIntakeTarget = typeof MAIL_INTAKE_TARGETS[number];

export const MAIL_INTAKE_ITEM_STATUSES = [
  'processing', 'filed', 'reply_attached', 'pending_review', 'registered', 'no_address', 'rejected_sender', 'failed',
] as const;
export type MailIntakeItemStatus = typeof MAIL_INTAKE_ITEM_STATUSES[number];

export interface MailIntakeAddress {
  id: string;
  projectId: string;
  projectName?: string | null;
  address: string;
  target: MailIntakeTarget;
  documentCategory: string | null;
  rfiDiscipline: string | null;
  fileAsUserId: string;
  fileAsUserName?: string | null;
  alertRole: string | null;
  allowedSenderDomains: string[];
  isActive: boolean;
  createdAt?: string;
}

/** One file of an intake item: where it was stored, or why it was not. */
export interface MailIntakeFile {
  name: string;
  size: number;
  contentType: string;
  storageKey: string | null;
  skippedReason: 'not_stored' | 'type' | 'size' | 'too_many' | 'inline' | 'download_failed' | null;
  /** Documents queue: set once the reviewer registered the file in the Documents Hub. */
  drawingId?: string | null;
  dismissed?: boolean;
}

export interface MailIntakeItem {
  id: string;
  addressId: string | null;
  projectId: string | null;
  openinboxMessageId: number;
  openinboxThreadId: number | null;
  fromAddress: string;
  fromName: string | null;
  subject: string;
  receivedAt: string;
  target: MailIntakeTarget | null;
  status: MailIntakeItemStatus;
  resourceType: string | null;
  resourceId: string | null;
  parentItemId: string | null;
  files: MailIntakeFile[];
  bodyText: string | null;
  errorCode: string | null;
  createdAt: string;
}

export interface MailIntakeConnectionPublic {
  baseUrl: string;
  lastSyncAt: string | null;
  lastErrorCode: string | null;
  /** The path to give OpenInbox, without the token (the token is shown once, when it is created). */
  webhookPath: string;
}
