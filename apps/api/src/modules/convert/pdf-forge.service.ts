import {
  BadRequestException, HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import {
  PDF_FORGE_MAX_UPLOAD_BYTES, PDF_FORGE_MAX_UPLOAD_MB, type PdfForgeOperation, type PdfForgeStatus,
} from '@engineeringos/types';
import { errorMessage } from '../../common/exceptions/error-message';
import { StorageService } from '../storage/storage.service';
import { extensionOf } from './convert.service';

// PDF Forge (Toolbox). Each edit runs in engineeringos-ai-service (routers/pdf_tools.py, Paperbat's command-line
// PDF program); this service hands it the files the user uploaded to storage and returns the result straight to the
// browser, which keeps the working copy. Nothing is kept: every uploaded file is deleted after every attempt, and
// the result is never stored.
const SERVICE_TIMEOUT_MS = 170_000;      // the program's own limit is 150 s
const STATUS_CACHE_MS = 10 * 60_000;
const ALLOWED = new Set(['pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp']);
const UNREACHABLE = 'PDF Forge could not be reached. Please try again in a minute.';

export interface PdfForgeResult {
  body: Buffer;
  filename: string;
  contentType: string;
  files: number;
}

@Injectable()
export class PdfForgeService {
  private readonly logger = new Logger(PdfForgeService.name);
  private readonly baseUrl: string;
  private readonly secret: string;
  private status: { at: number; value: PdfForgeStatus } | null = null;

  constructor(config: ConfigService, private readonly storage: StorageService) {
    this.baseUrl = `${config.get<string>('app.aiServiceUrl') ?? 'http://localhost:8001'}/pdf`;
    this.secret = config.get<string>('app.internalServiceSecret') ?? '';
  }

  async getStatus(): Promise<PdfForgeStatus> {
    if (this.status && Date.now() - this.status.at < STATUS_CACHE_MS) return this.status.value;
    const value = (await (await this.call('/status')).json()) as PdfForgeStatus;
    // Not installed yet is asked again on the next request, so a fresh deploy shows up without a restart.
    if (value.available) this.status = { at: Date.now(), value };
    return value;
  }

  async getUploadUrl(companyId: string, userId: string, filename: string, declaredSizeBytes?: number) {
    const ext = extensionOf(filename);
    if (!ext || !ALLOWED.has(ext)) throw new BadRequestException('PDF Forge takes PDF, Word (.docx), PNG, JPG and WebP files.');
    if (declaredSizeBytes !== undefined && declaredSizeBytes > PDF_FORGE_MAX_UPLOAD_BYTES) {
      throw new BadRequestException(tooBig(declaredSizeBytes));
    }
    const key = `${pdfForgeKeyPrefix(companyId, userId)}${randomUUID()}.${ext}`;
    const url = await this.storage.getUploadUrl(key, 'application/octet-stream', PDF_FORGE_MAX_UPLOAD_BYTES);
    return { ...url, storageKey: key };
  }

  async run(
    companyId: string,
    userId: string,
    input: { op: PdfForgeOperation; options?: Record<string, unknown>; inputs: { storageKey: string; filename: string }[] },
  ): Promise<PdfForgeResult> {
    // Only keys issued to this user for PDF Forge: nobody can point it at another file in storage.
    const prefix = pdfForgeKeyPrefix(companyId, userId);
    for (const { storageKey } of input.inputs) {
      if (!storageKey.startsWith(prefix) || storageKey.includes('..')) {
        throw new BadRequestException('storageKey was not issued to you for PDF Forge.');
      }
    }
    const options = JSON.stringify(input.options ?? {});
    if (options.length > 100_000) throw new BadRequestException('The tool\'s settings are too large.');
    try {
      let total = 0;
      const form = new FormData();
      form.append('op', input.op);
      form.append('options', options);
      for (const [i, { storageKey, filename }] of input.inputs.entries()) {
        const size = await this.storage.getObjectSize(storageKey);
        if (size === null) throw new BadRequestException('An uploaded file was not found. Upload it again.');
        total += size;
        if (total > PDF_FORGE_MAX_UPLOAD_BYTES) throw new BadRequestException(tooBig(total));
        const body = await this.storage.download(storageKey);
        form.append(i === 0 ? 'file' : 'extra', new Blob([body]), filename);
      }
      const res = await this.call('/run', { method: 'POST', body: form });
      const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
      const filename = decodeHeader(res.headers.get('x-pdf-filename'))
        || (contentType.startsWith('application/json') ? `${input.op}.json` : 'document.pdf');
      return {
        body: Buffer.from(await res.arrayBuffer()),
        filename,
        contentType,
        files: Number(res.headers.get('x-pdf-files') ?? '1') || 1,
      };
    } finally {
      for (const { storageKey } of input.inputs) {
        await this.storage.deleteIfExists(storageKey).catch((err: unknown) =>
          this.logger.warn(`Could not delete PDF Forge upload ${storageKey}: ${errorMessage(err)}`));
      }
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
      this.logger.warn(`PDF Forge unreachable at ${this.baseUrl}${path}: ${cause}`);
      throw new ServiceUnavailableException(UNREACHABLE);
    }
    if (res.ok) return res;
    const detail = await res.text().catch(() => '');
    const message = readableDetail(detail);
    if (res.status === 413) throw new HttpException(message || tooBig(), HttpStatus.PAYLOAD_TOO_LARGE);
    if (res.status === 422) throw new HttpException(message || 'PDF Forge could not do this with this file.', HttpStatus.UNPROCESSABLE_ENTITY);
    if (res.status === 404 && path === '/status') return new Response(JSON.stringify({ available: false, operations: [] }));
    this.logger.warn(`PDF Forge returned ${res.status} for ${path}: ${detail.slice(0, 300)}`);
    throw new ServiceUnavailableException(res.status === 503 && message ? message : UNREACHABLE);
  }
}

export function pdfForgeKeyPrefix(companyId: string, userId: string): string {
  return `${companyId}/tool-pdf/${userId}/`;
}

function tooBig(bytes?: number): string {
  const size = bytes === undefined ? 'These files are' : `These files are ${(bytes / 1024 / 1024).toFixed(1)} MB,`;
  return `${size} over the ${PDF_FORGE_MAX_UPLOAD_MB} MB limit for PDF Forge.`;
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
