import { Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { AiClientService } from '../ai-platform/ai-service-client/ai-client.service';
import { StorageService } from '../storage/storage.service';
import { assertStorageKeyOwnedBy } from '../storage/storage-ownership';
import { verifyUploadedSize } from '../storage/verify-uploaded-size';
import { errorMessage } from '../../common/exceptions/error-message';
import { parseRfiDocument, parseRfiReply, type RfiDocumentFields } from './rfi-document-parser';
import type { ReadRfiFileDto } from './dto/read-rfi-file.dto';

const MAX_BYTES = 25 * 1024 * 1024;

/** Reads an uploaded RFI or reply file so the Upload RFI screen can fill itself in. The upload is not kept. */
@Injectable()
export class RfiPrefillService {
  private readonly logger = new Logger(RfiPrefillService.name);

  constructor(private readonly storage: StorageService, private readonly ai: AiClientService) {}

  async readFile(companyId: string, projectId: string, dto: ReadRfiFileDto): Promise<RfiDocumentFields> {
    // Ownership first: a key outside this company/project is never read or deleted.
    assertStorageKeyOwnedBy(dto.storageKey, companyId, projectId, ['rfi-attachments']);
    await verifyUploadedSize(this.storage, dto.storageKey, MAX_BYTES, { noun: 'file', before: 'reading it', limitFor: 'reading an RFI' });
    try {
      const { text } = await this.ai.readDocumentText(dto.filename, await this.storage.download(dto.storageKey));
      return dto.kind === 'reply' ? { answer: parseRfiReply(text) } : parseRfiDocument(text);
    } catch (err) {
      this.logger.warn(`RFI file could not be read: ${errorMessage(err)}`);
      throw new UnprocessableEntityException("This file couldn't be read. Fill in the fields by hand, or try a PDF, Word file or clearer picture.");
    } finally {
      await this.storage.deleteIfExists(dto.storageKey).catch(() => undefined);
    }
  }
}
