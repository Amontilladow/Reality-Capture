import {
  BadRequestException, HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException,
} from '@nestjs/common';
import { errorMessage } from '../../common/exceptions/error-message';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import {
  CONVERT_MAX_UPLOAD_BYTES, CONVERT_MAX_UPLOAD_MB, type ConvertFormatList, type ConvertTargets,
} from '@engineeringos/types';
import { StorageService } from '../storage/storage.service';

// Magical converter (Toolbox). The conversion itself runs in engineeringos-ai-service (routers/convert.py, Filee's
// command-line converter); this service hands it files the user uploaded to storage and returns the result straight
// to the browser. Nothing is kept: the uploaded original is deleted after every attempt, and the converted file is
// never stored.
const SERVICE_TIMEOUT_MS = 200_000;      // the converter's own limit is 180 s
const LIST_CACHE_MS = 10 * 60_000;
const EXTENSION = /^[a-z0-9]{1,12}$/;
const UNREACHABLE = 'The converter could not be reached. Please try again in a minute.';

export interface ConvertedFile {
  body: Buffer;
  filename: string;
  contentType: string;
  files: number;
}

@Injectable()
export class ConvertService {
  private readonly logger = new Logger(ConvertService.name);
  private readonly baseUrl: string;
  private readonly secret: string;
  private formats: { at: number; list: ConvertFormatList } | null = null;
  private readonly targetsCache = new Map<string, ConvertTargets>();

  constructor(config: ConfigService, private readonly storage: StorageService) {
    this.baseUrl = `${config.get<string>('app.aiServiceUrl') ?? 'http://localhost:8001'}/convert`;
    this.secret = config.get<string>('app.internalServiceSecret') ?? '';
  }

  async listFormats(): Promise<ConvertFormatList> {
    if (this.formats && Date.now() - this.formats.at < LIST_CACHE_MS) return this.formats.list;
    const list = (await (await this.call('/formats')).json()) as ConvertFormatList;
    // An unavailable converter is asked again on the next request, so a fresh deploy shows up without a restart.
    if (list.available) this.formats = { at: Date.now(), list };
    return list;
  }

  async getTargets(formatId: string): Promise<ConvertTargets> {
    if (!/^[a-z0-9_]{1,24}$/.test(formatId)) throw new BadRequestException('Unknown format.');
    const cached = this.targetsCache.get(formatId);
    if (cached) return cached;
    const targets = (await (await this.call(`/targets/${formatId}`)).json()) as ConvertTargets;
    this.targetsCache.set(formatId, targets);
    return targets;
  }

  async getUploadUrl(companyId: string, userId: string, filename: string, declaredSizeBytes?: number) {
    const ext = extensionOf(filename);
    if (!ext) throw new BadRequestException('This file has no extension, so the converter cannot tell what it is.');
    if (declaredSizeBytes !== undefined && declaredSizeBytes > CONVERT_MAX_UPLOAD_BYTES) {
      throw new BadRequestException(tooBig(declaredSizeBytes));
    }
    const key = `${keyPrefix(companyId, userId)}${randomUUID()}.${ext}`;
    const url = await this.storage.getUploadUrl(key, 'application/octet-stream', CONVERT_MAX_UPLOAD_BYTES);
    return { ...url, storageKey: key };
  }

  async convert(companyId: string, userId: string, input: { storageKey: string; filename: string; target: string }): Promise<ConvertedFile> {
    // Only a key issued to this user for the converter: nobody can point it at another file in storage.
    const key = input.storageKey;
    if (!key.startsWith(keyPrefix(companyId, userId)) || key.includes('..')) {
      throw new BadRequestException('storageKey was not issued to you for the converter.');
    }
    try {
      const size = await this.storage.getObjectSize(key);
      if (size === null) throw new BadRequestException('The uploaded file was not found. Upload it again.');
      if (size > CONVERT_MAX_UPLOAD_BYTES) throw new BadRequestException(tooBig(size));
      const original = await this.storage.download(key);
      const form = new FormData();
      form.append('target', input.target);
      form.append('file', new Blob([original]), input.filename);
      const res = await this.call('/run', { method: 'POST', body: form });
      const filename = decodeHeader(res.headers.get('x-convert-filename')) || `converted.${input.target}`;
      return {
        body: Buffer.from(await res.arrayBuffer()),
        filename,
        contentType: res.headers.get('content-type') ?? 'application/octet-stream',
        files: Number(res.headers.get('x-convert-files') ?? '1') || 1,
      };
    } finally {
      await this.storage.deleteIfExists(key).catch((err: unknown) =>
        this.logger.warn(`Could not delete converter upload ${key}: ${errorMessage(err)}`));
    }
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: { 'X-Internal-Service-Secret': this.secret },
        signal: AbortSignal.timeout(SERVICE_TIMEOUT_MS),
      });
    } catch (err) {
      const cause = err instanceof Error ? ((err.cause as Error | undefined)?.message ?? err.message) : String(err);
      this.logger.warn(`Converter unreachable at ${this.baseUrl}${path}: ${cause}`);
      throw new ServiceUnavailableException(UNREACHABLE);
    }
    if (res.ok) return res;
    const detail = await res.text().catch(() => '');
    const message = readableDetail(detail);
    if (res.status === 413) throw new HttpException(message || tooBig(), HttpStatus.PAYLOAD_TOO_LARGE);
    if (res.status === 422) throw new HttpException(message || 'The file could not be converted.', HttpStatus.UNPROCESSABLE_ENTITY);
    if (res.status === 404) throw new BadRequestException(message || 'Unknown format.');
    this.logger.warn(`Converter returned ${res.status} for ${path}: ${detail.slice(0, 500)}`);
    throw new ServiceUnavailableException(res.status === 503 && message ? message : UNREACHABLE);
  }
}

export function keyPrefix(companyId: string, userId: string): string {
  return `${companyId}/tool-convert/${userId}/`;
}

export function extensionOf(filename: string): string | null {
  const name = filename.replace(/\\/g, '/').split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  return EXTENSION.test(ext) ? ext : null;
}

function tooBig(bytes?: number): string {
  const size = bytes === undefined ? 'This file is' : `This file is ${(bytes / 1024 / 1024).toFixed(1)} MB,`;
  return `${size} over the ${CONVERT_MAX_UPLOAD_MB} MB limit for the converter.`;
}

function decodeHeader(value: string | null): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value).replace(/[\\/\r\n"]/g, '_');
  } catch {
    return '';
  }
}

function readableDetail(text: string): string {
  try {
    const parsed = JSON.parse(text) as { detail?: unknown };
    return typeof parsed.detail === 'string' ? parsed.detail : '';
  } catch {
    return '';
  }
}
