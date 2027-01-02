import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client, PutObjectCommand, CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, HeadBucketCommand,
  CreateMultipartUploadCommand, UploadPartCommand, ListPartsCommand, CompleteMultipartUploadCommand, AbortMultipartUploadCommand,
  ListObjectsV2Command, DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';
import type { Readable } from 'stream';
import { createWriteStream } from 'fs';
import { pipeline } from 'stream/promises';

// Lower-case extension of an uploaded file's name for its storage key; 'bin' when the name has none ("README",
// "file.", ".env"). Same rule as fileExtensionOf() in @engineeringos/types, except that '?' and '#' are kept as part
// of the name: they are ordinary characters in a file name ("Drawing #3.pdf"), not a URL query or fragment.
export function keyExtensionOf(filename: string): string {
  // A request can send a list where text is expected; a list has lastIndexOf and slice too, so check first.
  if (typeof filename !== 'string') return 'bin';
  const base = filename.slice(Math.max(filename.lastIndexOf('/'), filename.lastIndexOf('\\')) + 1);
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(dot + 1).toLowerCase() : '') || 'bin';
}

// What a read link may be served as, decided by the key's extension and never by the Content-Type stored with
// the object: the uploader chooses that one (see getUploadUrl). Anything not listed is served as plain bytes.
const READ_CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav',
  txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', json: 'application/json',
};

export function readContentTypeOf(key: string): string | undefined {
  // GIS job outputs (<company>/gis-prep/<project>/<job>/...) are written by the server itself and keep the type they
  // were stored with. Client uploads into gis-prep have four segments, so they do not qualify.
  const segments = key.split('/');
  if (segments[1] === 'gis-prep' && segments.length > 4) return undefined;
  return READ_CONTENT_TYPES[keyExtensionOf(key)] ?? 'application/octet-stream';
}

@Injectable()
export class StorageService {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private readonly presignExpiresIn: number;
  private readonly logger = new Logger(StorageService.name);

  constructor(config: ConfigService) {
    this.bucket = config.get<string>('storage.bucket')!;
    this.presignExpiresIn = config.get<number>('storage.presignExpiresIn', 3600);
    this.s3 = new S3Client({
      endpoint: config.get<string>('storage.endpoint'),
      region: config.get<string>('storage.region', 'us-east-1'),
      credentials: {
        accessKeyId: config.get<string>('storage.accessKeyId')!,
        secretAccessKey: config.get<string>('storage.secretAccessKey')!,
      },
      forcePathStyle: true, // Required for MinIO and Cloudflare R2
      // Newer SDK versions add a checksum by default to every request/presigned
      // URL. Cloudflare R2 (and MinIO) don't handle that identically to real S3
      // in the presigned-URL signing flow, which breaks the signature entirely.
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
  }

  // Generate a key for a new object; structured for easy browsing and lifecycle rules
  generateKey(companyId: string, projectId: string, type: 'captures' | 'drawings' | 'documents' | 'avatars' | 'issues' | 'rfi-attachments' | 'qaqc-attachments' | 'branding' | 'snag-items' | 'email-attachments' | 'gis-prep' | 'edar-evidence' | 'nexus' | 'amnex', filename: string): string {
    return `${companyId}/${type}/${projectId}/${randomUUID()}.${keyExtensionOf(filename)}`;
  }

  // Workforce screenshots have no projectId (they aren't project-scoped),
  // so they get their own small key builder rather than forcing a fake
  // project segment through generateKey()'s shape.
  generateWorkforceScreenshotKey(companyId: string, userId: string): string {
    return `${companyId}/workforce-screenshots/${userId}/${randomUUID()}.jpg`;
  }

  // Get a presigned URL for direct browser upload (client never touches our server for file data)
  //
  // Deliberately does NOT sign ContentLength: several callers only have a
  // maximum-allowed size at this point, not the real file size, and since
  // ContentLength is a signed header, presigning it forces the actual PUT's
  // Content-Length to match exactly or the provider rejects it as a
  // signature mismatch; breaking every upload that isn't precisely that
  // many bytes. Real max-size enforcement belongs in a bucket lifecycle
  // rule or a post-upload check, not the signature.
  //
  // ContentType is NOT enforced either: with this client's config the
  // presigned URL's only signed header is `host`, so the browser's PUT may
  // send any Content-Type and the object is stored with whatever it sent.
  // Treat `contentType` as a default, never as a guarantee; downloads that
  // must be inert go through getDownloadUrl()'s ResponseContentType.
  async getUploadUrl(key: string, contentType: string, _maxSizeBytes?: number): Promise<{ uploadUrl: string; storageKey: string }> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
      Metadata: { uploadedAt: new Date().toISOString() },
    });

    const uploadUrl = await getSignedUrl(this.s3, command, { expiresIn: 900 }); // 15 min for upload
    return { uploadUrl, storageKey: key };
  }

  // Get a presigned URL for reading a private object
  async getReadUrl(key: string, expiresIn?: number): Promise<string> {
    const command = new GetObjectCommand({ Bucket: this.bucket, Key: key, ResponseContentType: readContentTypeOf(key) });
    return getSignedUrl(this.s3, command, { expiresIn: expiresIn ?? this.presignExpiresIn });
  }

  // Short-lived presigned download that is always served as an attachment with a neutral content type, so a
  // stored file (installer, script, HTML, SVG) can never be rendered or run by the browser from our origin.
  // The filename is sanitised for the header; the key itself is never derived from it.
  async getDownloadUrl(key: string, filename: string, expiresIn = 120): Promise<string> {
    const safe = filename.replace(/[\u0000-\u001f\u007f"\\/]/g, '_').slice(0, 200) || 'download';
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentType: 'application/octet-stream',
      ResponseContentDisposition: `attachment; filename="${safe.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safe)}`,
    });
    return getSignedUrl(this.s3, command, { expiresIn });
  }

  // Server-side copy inside the bucket. Used to promote a client-uploaded "incoming" object to its final,
  // client-unwritable key, so the presigned PUT the browser held can never overwrite a registered file.
  async copy(sourceKey: string, destKey: string): Promise<void> {
    await this.s3.send(new CopyObjectCommand({
      Bucket: this.bucket,
      Key: destKey,
      CopySource: `${this.bucket}/${sourceKey.split('/').map(encodeURIComponent).join('/')}`,
      MetadataDirective: 'REPLACE',
      ContentType: 'application/octet-stream',
    }));
  }

  // Resolve multiple keys to presigned URLs in one call (batch for list endpoints)
  async resolveUrls(keys: (string | null | undefined)[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    await Promise.all(
      keys.filter(Boolean).map(async (key) => {
        try {
          result.set(key!, await this.getReadUrl(key!));
        } catch (err) {
          this.logger.warn(`Could not generate URL for key ${key!}`, err);
        }
      }),
    );
    return result;
  }

  async delete(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  // Deletes an object and swallows the error; used to clean up an object a
  // client already PUT to storage but that failed a post-upload check (e.g.
  // real size exceeds the declared limit). The upload already happened; a
  // failed cleanup attempt must not be allowed to turn into the caller's own
  // error, or mask the original rejection reason.
  async deleteIfExists(key: string): Promise<void> {
    try {
      await this.delete(key);
    } catch (err) {
      this.logger.warn(`Could not clean up rejected object ${key}`, err);
    }
  }

  // The presigned PUT this class hands out (see getUploadUrl's comment) has
  // no enforced size limit; a client can declare one size and upload a
  // different, larger one. This is the other half of real enforcement: a
  // HEAD request against the actual stored object, checked by the caller
  // against its real limit *before* trusting the upload or queuing it for
  // processing. Returns null if the object doesn't exist (upload never
  // completed, or was already cleaned up).
  async getObjectSize(key: string): Promise<number | null> {
    try {
      const result = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return result.ContentLength ?? null;
    } catch (err) {
      const code = (err as { name?: string; $metadata?: { httpStatusCode?: number } })?.name;
      if (code === 'NotFound' || code === 'NoSuchKey') return null;
      throw err;
    }
  }

  // Server-side download/upload, for workers that actually need the bytes
  // (e.g. image-processing.processor.ts generating renditions) rather than
  // just handing the client a presigned URL. Mirrors
  // apps/ifc-service/src/storage/storage.service.ts's implementation.
  async download(key: string): Promise<Buffer> {
    const result = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const stream = result.Body as Readable;
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks);
  }

  // For objects too large to hold in memory (drawing packages): streamed straight to disk.
  async downloadToFile(key: string, filePath: string): Promise<void> {
    const result = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    await pipeline(result.Body as Readable, createWriteStream(filePath));
  }

  // The object as a stream, for a download the API sends on without holding the whole file in memory.
  async getStream(key: string): Promise<Readable> {
    const result = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return result.Body as Readable;
  }

  async upload(key: string, body: Buffer, contentType = 'application/octet-stream'): Promise<void> {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }

  // ── Multipart upload (objects over the 5 GB single-PUT ceiling, or any upload
  // the browser sends in parts so it can retry one part instead of the whole
  // file). The browser PUTs each part to a presigned URL; completion lists the
  // parts server-side, so the bucket's CORS rules never need to expose ETag.
  async createMultipartUpload(key: string): Promise<string> {
    const r = await this.s3.send(new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key, ContentType: 'application/octet-stream' }));
    if (!r.UploadId) throw new Error('Storage did not return an upload id');
    return r.UploadId;
  }

  async getUploadPartUrl(key: string, uploadId: string, partNumber: number, expiresIn = 3600): Promise<string> {
    return getSignedUrl(this.s3, new UploadPartCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumber: partNumber }), { expiresIn });
  }

  async completeMultipartUpload(key: string, uploadId: string): Promise<void> {
    const parts: { PartNumber: number; ETag: string }[] = [];
    let marker: string | undefined;
    do {
      const r = await this.s3.send(new ListPartsCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, PartNumberMarker: marker }));
      for (const p of r.Parts ?? []) if (p.PartNumber && p.ETag) parts.push({ PartNumber: p.PartNumber, ETag: p.ETag });
      marker = r.IsTruncated ? r.NextPartNumberMarker : undefined;
    } while (marker);
    if (parts.length === 0) throw new Error('No parts were uploaded');
    parts.sort((a, b) => a.PartNumber - b.PartNumber);
    await this.s3.send(new CompleteMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId, MultipartUpload: { Parts: parts } }));
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    try {
      await this.s3.send(new AbortMultipartUploadCommand({ Bucket: this.bucket, Key: key, UploadId: uploadId }));
    } catch (err) {
      this.logger.warn(`Could not abort multipart upload for ${key}`, err);
    }
  }

  // Deletes every object under a prefix (e.g. one expired share's folder).
  async deletePrefix(prefix: string): Promise<number> {
    let deleted = 0;
    let token: string | undefined;
    do {
      const r = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
      const keys = (r.Contents ?? []).map((o) => o.Key).filter((k): k is string => Boolean(k));
      if (keys.length) {
        await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } }));
        deleted += keys.length;
      }
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return deleted;
  }

  // Cheap reachability probe for the readiness check; confirms the bucket
  // is reachable with these credentials, without reading or returning any
  // object data or exposing the endpoint/credentials themselves. Deliberately
  // returns a plain boolean rather than throwing, so a transient provider
  // blip degrades one field of the readiness response instead of a 5xx.
  async checkConnectivity(): Promise<boolean> {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return true;
    } catch (err) {
      this.logger.warn('Object storage connectivity check failed', err);
      return false;
    }
  }
}