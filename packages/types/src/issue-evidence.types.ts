import { fileExtensionOf } from './project-document.types';

// Photos, videos and scanned documents on issues (owner, 1 Jan 2027): any of these counts as proof when closing.
const EVIDENCE_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'tif', 'tiff'];
const EVIDENCE_VIDEO_EXTENSIONS = ['mp4', 'mov'];
export const ISSUE_EVIDENCE_EXTENSIONS: readonly string[] = [...EVIDENCE_IMAGE_EXTENSIONS, ...EVIDENCE_VIDEO_EXTENSIONS, 'pdf'];
/** What an issue accepts as a file: the evidence types, and office files that do not count as proof. */
export const ISSUE_FILE_EXTENSIONS: readonly string[] = [...ISSUE_EVIDENCE_EXTENSIONS, 'xls', 'xlsx', 'doc', 'docx', 'zip'];

export const ISSUE_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const ISSUE_VIDEO_MAX_BYTES = 200 * 1024 * 1024;
export const issueFileMaxBytes = (filename: string): number =>
  EVIDENCE_VIDEO_EXTENSIONS.includes(fileExtensionOf(filename)) ? ISSUE_VIDEO_MAX_BYTES : ISSUE_FILE_MAX_BYTES;

export const isIssueImage = (filename: string): boolean => ['jpg', 'jpeg', 'png', 'webp'].includes(fileExtensionOf(filename));

/** For a file picker. */
export const ISSUE_EVIDENCE_ACCEPT = 'image/*,video/mp4,video/quicktime,.pdf';
