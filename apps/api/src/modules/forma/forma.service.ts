import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Readable } from 'stream';
import { StorageService } from '../storage/storage.service';

/**
 * FORMA by M4OS, the downloadable formwork product. The release is a zip in object storage plus a manifest beside it,
 * both written by scripts/publish-forma-release.mjs, which measures size and SHA-256 from the file itself. Nothing here
 * is typed by hand, and with no manifest the product shows as "not released yet".
 */
export const FORMA_MANIFEST_KEY = 'releases/forma/latest.json';
const KEY_PREFIX = 'releases/forma/';

export interface FormaRelease {
  version: string;
  releaseDate: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  requirements: string[];
  notice: string;
}
type Manifest = FormaRelease & { key: string };

export function parseManifest(raw: string): Manifest | null {
  let m: Partial<Manifest>;
  try {
    m = JSON.parse(raw) as Partial<Manifest>;
  } catch {
    return null;
  }
  const ok =
    !!m &&
    typeof m.version === 'string' && /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(m.version) &&
    typeof m.releaseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.releaseDate) &&
    typeof m.fileName === 'string' && /^[A-Za-z0-9._-]+\.zip$/.test(m.fileName) &&
    typeof m.key === 'string' && m.key.startsWith(KEY_PREFIX) && !m.key.includes('..') &&
    typeof m.sizeBytes === 'number' && Number.isInteger(m.sizeBytes) && m.sizeBytes > 0 &&
    typeof m.sha256 === 'string' && /^[0-9a-f]{64}$/.test(m.sha256) &&
    Array.isArray(m.requirements) && m.requirements.every((r) => typeof r === 'string') &&
    typeof m.notice === 'string';
  return ok ? (m as Manifest) : null;
}

const isMissing = (error: unknown) => {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NoSuchKey' || e?.name === 'NotFound' || e?.$metadata?.httpStatusCode === 404;
};

@Injectable()
export class FormaService {
  private readonly logger = new Logger(FormaService.name);

  constructor(private readonly storage: StorageService) {}

  private async manifest(): Promise<Manifest | null> {
    let raw: Buffer;
    try {
      raw = await this.storage.download(FORMA_MANIFEST_KEY);
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
    const parsed = parseManifest(raw.toString('utf8'));
    if (!parsed) this.logger.error(`${FORMA_MANIFEST_KEY} is not a valid release manifest`);
    return parsed;
  }

  /** What the product page shows; the storage key stays on the server. */
  async release(): Promise<FormaRelease | null> {
    const m = await this.manifest();
    if (!m) return null;
    const { key: _key, ...publicFields } = m;
    return publicFields;
  }

  async open(): Promise<{ release: FormaRelease; stream: Readable }> {
    const m = await this.manifest();
    if (!m) throw new NotFoundException('FORMA has not been released yet.');
    // A manifest that disagrees with the stored file would give a truncated or corrupt download.
    const size = await this.storage.getObjectSize(m.key);
    if (size !== m.sizeBytes) {
      this.logger.error(`${m.key}: stored size ${size} does not match the manifest size ${m.sizeBytes}`);
      throw new ServiceUnavailableException('The FORMA download is being updated. Try again shortly.');
    }
    const { key, ...release } = m;
    return { release, stream: await this.storage.getStream(key) };
  }
}
