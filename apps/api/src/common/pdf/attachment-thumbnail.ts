import sharp from 'sharp';
import { fileExtensionOf } from '@engineeringos/types';

// Raster images small enough to show as an inline thumbnail in an export's
// summary (react-pdf and exceljs both take these). Everything else (pdf,
// docx, dwg, ...) gets a plain text line.
const THUMBNAIL_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

export function isThumbnailImage(filename: string): boolean {
  return THUMBNAIL_EXTENSIONS.has(fileExtensionOf(filename));
}

// Shrinks an attachment image for a ~150x110pt thumbnail card: 900px on the
// longest side, JPEG quality 78 (smaller than the 1920px capture preview,
// since a multi-MB phone photo would otherwise bloat the export). 'inside'
// only ever shrinks, never crops, and .rotate() applies the EXIF
// orientation first so a sideways phone photo isn't printed sideways.
export async function resizeAttachmentThumbnail(buffer: Buffer): Promise<Buffer> {
  return sharp(buffer)
    .rotate()
    .resize(900, 900, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 78 })
    .toBuffer();
}
