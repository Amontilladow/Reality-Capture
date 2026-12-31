import { ScheduleParseError, type ParsedSchedule } from './schedule-model';
import { parseXer } from './xer';
import { parseMspXml, parseP6Xml } from './xml';

/** XER is usually Windows-1252; XML is UTF-8. */
export function decodeScheduleFile(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

export function parseScheduleFile(fileName: string, buffer: Buffer): ParsedSchedule {
  const text = decodeScheduleFile(buffer);
  if (/\.xer$/i.test(fileName)) return parseXer(text);
  if (/\.xml$/i.test(fileName)) return text.slice(0, 4000).includes('APIBusinessObjects') ? parseP6Xml(text) : parseMspXml(text);
  throw new ScheduleParseError('Upload a Primavera .xer file, or a P6 or Microsoft Project .xml export. .mpp files are not supported: save as XML.');
}
