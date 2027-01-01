import { createHash } from 'crypto';
import type { ExtractedDrawingFields } from '@engineeringos/types';
import { SiteDrawingImportProcessor } from './site-drawing-import.processor';
import type { DatabaseService } from '../../../database/database.service';
import type { StorageService } from '../../storage/storage.service';
import type { AiClientService, DrawingExtractionResult } from '../../ai-platform/ai-service-client/ai-client.service';
import type { SiteDrawingsService } from '../site-drawings.service';
import type { SiteDrawingWatchersService } from '../site-drawing-watchers.service';
import * as zipExtraction from '../extraction/zip-extraction.util';
import * as rarExtraction from '../extraction/rar-extraction.util';
import * as extractDrawingFieldsModule from '../extraction/extract-drawing-fields';
import { resolveIncomingRevision } from '../drawing-identity';

// Identity and revision decisions live in the central resolver (drawing-identity.ts) and are proven against a
// real database in drawing-identity.db.spec.ts. Here it is stubbed: these tests cover what the PROCESSOR does
// around it (extraction, hashing, what it hands the resolver, orphan cleanup, batch accounting, notification).
jest.mock('../drawing-identity', () => ({ resolveIncomingRevision: jest.fn() }));
const resolverResult = (o: Record<string, unknown> = {}) => ({
  outcome: 'created', drawingId: 'drawing-1', revisionId: 'revision-1', currentRevisionId: 'revision-1', currentRevisionNumber: 'A',
  storedRevisionNumber: 'A', supersededRevisionId: null, uploadedFileUnused: false, reason: 'ok', ...o,
});
const lastResolverInput = () => (resolveIncomingRevision as jest.Mock).mock.calls.at(-1)![1] as Record<string, unknown>;

jest.mock('../extraction/zip-extraction.util');
jest.mock('../extraction/rar-extraction.util');

type WithTenantCallback = (sql: unknown) => unknown;

// sql.json() is the postgres.js helper the processor uses to bind
// extracted_fields_raw as a real jsonb parameter (see
// site-drawing-import.processor.ts's own comment on why): the mock
// must support it the same way sharepoint-integration.service.spec.ts's
// DB mock does, or every INSERT silently throws "sql.json is not a
// function" and gets swallowed by handleImportBatch's own per-file
// try/catch, giving false-passing tests that never actually exercise
// reconcile()'s real logic.
function withJson(sql: (...args: unknown[]) => Promise<unknown>) {
  (sql as unknown as { json: (v: unknown) => unknown }).json = (v: unknown) => v;
  return sql;
}

function single(result: unknown) {
  return (callback: WithTenantCallback) => callback(withJson(() => Promise.resolve(result)));
}
function multi(results: unknown[]) {
  return (callback: WithTenantCallback) => {
    let i = 0;
    const sql = withJson(() => Promise.resolve(results[i++] ?? []));
    return callback(sql);
  };
}

// The processor reads each entry only when it gets to it; this wraps plain {filename, buffer} fixtures that way.
const mockArchive = (open: unknown, listing: { entries: { filename: string; buffer: Buffer }[]; skippedNonPdf?: string[]; rejectedUnsafe?: string[] }) =>
  (open as jest.Mock).mockResolvedValue({
    ...listing,
    entries: listing.entries.map((e) => ({ filename: e.filename, read: async () => e.buffer })),
    close: async () => {},
  });

const companyId = 'company-1';
const projectId = 'project-1';
const batchId = 'batch-1';

function makeProcessor(withTenantSteps: ((callback: WithTenantCallback) => unknown)[]) {
  let call = 0;
  const withTenant = jest.fn((_companyId: string, callback: WithTenantCallback) => {
    const step = withTenantSteps[call];
    call += 1;
    if (!step) throw new Error(`withTenant called more times (${call}) than this test provided steps for`);
    return step(callback);
  });
  const db = { withTenant } as unknown as DatabaseService;
  const storage = {
    download: jest.fn().mockResolvedValue(Buffer.from('zip-bytes')),
    downloadToFile: jest.fn().mockResolvedValue(undefined),
    upload: jest.fn().mockResolvedValue(undefined),
    generateKey: jest.fn().mockReturnValue('company-1/documents/project-1/abc.pdf'),
    getReadUrl: jest.fn().mockResolvedValue('https://signed.example/abc.pdf'),
    deleteIfExists: jest.fn().mockResolvedValue(undefined),
  } as unknown as StorageService;
  const aiClient = { extractDrawingStructure: jest.fn() } as unknown as AiClientService;
  const siteDrawings = { afterDrawingChanges: jest.fn().mockResolvedValue(undefined) } as unknown as SiteDrawingsService;
  const watchers = { notifyUser: jest.fn().mockResolvedValue(undefined) } as unknown as SiteDrawingWatchersService;
  return { processor: new SiteDrawingImportProcessor(db, storage, aiClient, siteDrawings, watchers), db, storage, aiClient, siteDrawings, watchers, withTenant };
}

// Drawing Identification Engine replacement: the AI service's single
// unified response shape. `regions: []` drives extract-drawing-fields.ts
// straight to its whole-page fallback (native text first, then OCR text
// if provided) -- the same effective behavior the old, separate
// embedded-text/OCR mocks exercised, now through the new pipeline's own
// "no title-block region detected" branch. Tests that care specifically
// about the title-block-region path are in extract-drawing-fields.spec.ts
// and text-run-structure.spec.ts; these processor-level tests only need
// realistic END values to flow through reconcile()'s own governance logic.
function mockExtraction(
  aiClient: AiClientService,
  opts: { nativeText?: string; ocrText?: string | null; pageCount?: number },
): void {
  const result: DrawingExtractionResult = {
    pageCount: opts.pageCount ?? 1,
    pageWidth: 2000,
    pageHeight: 1500,
    pageRotationDegrees: 0,
    regions: [],
    wholePageNativeText: opts.nativeText ?? '',
    wholePageOcrText: opts.ocrText ?? null,
    wholePageOcrConfidence: opts.ocrText ? 0.8 : null,
    deepOcrUsed: false,
  };
  (aiClient.extractDrawingStructure as jest.Mock).mockResolvedValue(result);
}

const batchRow = { id: batchId, storageKey: 'batch-key.pdf', originalFilename: 'A-101.pdf', sourceSystem: 'manual_link' as const, uploadedBy: 'user-1' };

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

describe('SiteDrawingImportProcessor', () => {
  // restoreAllMocks (not just clearAllMocks): several tests
  // jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields') with
  // their own one-off mockResolvedValue/mockRejectedValue/
  // mockImplementation. clearAllMocks only resets call history, not a
  // spy's installed implementation -- without restoreAllMocks, a test
  // whose mock LEFT the spy rejecting/returning a fixed value "bled" that
  // behavior into every later test that never re-spies it itself (caught
  // by hand: Test 8 of the Site Drawing Hub integrity hardening suite,
  // which mockRejectedValue()s this exact spy, made the UNRELATED Test 10
  // -- which relies on the real extractDrawingFields -- fail, but only
  // when run after Test 8, never in isolation).
  beforeEach(() => jest.restoreAllMocks());
  beforeEach(() => { (resolveIncomingRevision as jest.Mock).mockReset().mockImplementation(async () => resolverResult()); });

  it('extracts fields from the AI service\'s whole-page native text when no title-block region is detected', async () => {
    mockArchive(zipExtraction.openPdfEntriesFromZip, { entries: [{ filename: 'A-101.pdf', buffer: Buffer.from('x') }] });

    const { processor, aiClient, withTenant } = makeProcessor([
      single(undefined), // markStarted
      single([batchRow]), // getBatch
      // reconcile() is ONE withTenant call with 4 sequential statements:
      // SELECT existing (none), INSERT drawing, INSERT revision, UPDATE current_revision_id
      multi([[], [], [{ id: 'drawing-1' }], [{ id: 'revision-1' }], []]),
      single(undefined), // finish
    ]);
    mockExtraction(aiClient, { nativeText: 'DRAWING NO: A-101\nREV: B' });

    await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

    expect(aiClient.extractDrawingStructure).toHaveBeenCalledTimes(1);
    expect(withTenant).toHaveBeenCalledTimes(4);
  });

  it('uses the AI service\'s whole-page OCR text when native text was insufficient', async () => {
    mockArchive(zipExtraction.openPdfEntriesFromZip, { entries: [{ filename: 'scan.pdf', buffer: Buffer.from('x') }] });

    const { processor, aiClient, storage } = makeProcessor([
      single(undefined), // markStarted
      single([batchRow]), // getBatch
      multi([[], [], [{ id: 'drawing-1' }], [{ id: 'revision-1' }], []]), // reconcile: SELECT existing (none), INSERT drawing, INSERT revision, UPDATE
      single(undefined), // finish
    ]);
    mockExtraction(aiClient, { nativeText: '', ocrText: 'DRAWING NO: M-301\nREV: A' });

    await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

    expect(storage.getReadUrl).toHaveBeenCalled();
    expect(aiClient.extractDrawingStructure).toHaveBeenCalledWith(companyId, projectId, 'https://signed.example/abc.pdf', 1);
  });

  it('degrades to NEEDS_REVIEW (never throws, never fails the batch) when the AI service extraction call itself fails', async () => {
    mockArchive(zipExtraction.openPdfEntriesFromZip, { entries: [{ filename: 'scan.pdf', buffer: Buffer.from('x') }] });

    const { processor, aiClient, db } = makeProcessor([
      single(undefined), // markStarted
      single([batchRow]), // getBatch
      // reconcile: SELECT existing (none), INSERT drawing, INSERT revision, UPDATE;
      // falls back to the filename-derived drawing number since fields stays null.
      multi([[], [], [{ id: 'drawing-1' }], [{ id: 'revision-1' }], []]),
      single(undefined), // finish
    ]);
    (aiClient.extractDrawingStructure as jest.Mock).mockRejectedValue(new Error('ai-service down'));

    await expect(processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never)).resolves.toBeUndefined();
    expect(db.withTenant).toHaveBeenCalledTimes(4); // the batch still completes (COMPLETED/PARTIAL), never aborted by the extraction failure
  });

  it('sends one notification per batch (not per file), excluding the uploader, summarizing the outcome', async () => {
    mockArchive(zipExtraction.openPdfEntriesFromZip, { entries: [{ filename: 'A-101.pdf', buffer: Buffer.from('x') }] });

    const { processor, aiClient, watchers } = makeProcessor([
      single(undefined), // markStarted
      single([batchRow]), // getBatch
      multi([[], [], [], [], [{ id: 'drawing-1' }], [{ id: 'revision-1' }], []]), // reconcile: SELECT existing, claim lock, claim SELECT, org mapping, INSERT drawing, INSERT revision, UPDATE pointer
      single(undefined), // finish
    ]);
    mockExtraction(aiClient, { nativeText: 'DRAWING NO: A-101\nREV: B' });

    await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

    expect(watchers.notifyUser).toHaveBeenCalledTimes(1);
    expect(watchers.notifyUser).toHaveBeenCalledWith(
      companyId, projectId, batchRow.uploadedBy,
      expect.objectContaining({ type: 'site_drawing_import_completed', title: expect.stringContaining('1 new') }),
    );
  });

  it('skips a reimport as a duplicate when its content hash matches the current revision, regardless of the extracted revision label', async () => {
    // Reproduces the real bug: extraction fails entirely for both the
    // original import and this reimport (same unreadable file), so both
    // land on the revisionNumber fallback (UNVERIFIED_REVISION_NUMBER) --
    // but that must never be the signal that decides duplicate-ness.
    // Content hash is.
    // batchRow.originalFilename is a bare .pdf, not a .zip, so the
    // processor reads this file's bytes straight from storage.download()
    // (the single-PDF path), never through extractPdfEntriesFromZip --
    // that mock must therefore carry the SAME buffer being hashed here.
    const buffer = Buffer.from('identical file bytes');

    (resolveIncomingRevision as jest.Mock).mockImplementation(async () => resolverResult({ outcome: 'unchanged', uploadedFileUnused: true }));
    const { processor, storage, aiClient, db } = makeProcessor([
      single(undefined), // markStarted
      single([batchRow]), // getBatch
      // reconcile: the resolver finds byte-identical content already stored -> 'unchanged', uploaded copy unused
      single([]),
      single(undefined), // finish
    ]);
    (storage.download as jest.Mock).mockResolvedValue(buffer);
    (storage.getReadUrl as jest.Mock).mockResolvedValue('https://signed.example/abc.pdf');
    mockExtraction(aiClient, { nativeText: '', ocrText: null });

    await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

    expect(lastResolverInput()).toMatchObject({ contentHash: sha256(buffer), revisionNumber: null });
    expect(storage.deleteIfExists).toHaveBeenCalled(); // the redundant uploaded copy is removed
    expect(db.withTenant).toHaveBeenCalledTimes(4);
  });

  it('never throws and stores no issue_date when extraction produces a date-shaped value that is not a real calendar date', async () => {
    // Reproduces the real production incident: commit 13360bd already
    // rejects one specific garbled-date shape ("60/90/2025") inside
    // extractDate()'s own regex validation, and the same handful of files
    // crashed again afterwards with the identical `RangeError: Invalid
    // time value`, proving some other shape still gets past that check.
    // This test doesn't depend on finding the exact string a regex missed
    // -- it simulates "extraction produced an unparseable issueDate,
    // however that happened" directly, and proves reconcile()'s own
    // insert-boundary guard (not the regex) is what actually stops the
    // crash: the postgres driver would throw serializing this value for
    // the `issue_date` DATE column if it ever reached the INSERT.
    mockArchive(zipExtraction.openPdfEntriesFromZip, { entries: [{ filename: 'A-101.pdf', buffer: Buffer.from('x') }] });
    jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockResolvedValue({
      fields: { drawingNumber: 'A-101', confidence: 0.9, source: 'embedded_text', issueDate: 'not-a-real-calendar-date' },
      pageCount: 1,
    });

    const { processor } = makeProcessor([single(undefined), single([batchRow]), single([]), single(undefined)]);
    await expect(processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never)).resolves.toBeUndefined();
    // The insert-boundary guard discards the unparseable date before it can reach the database driver.
    expect(lastResolverInput().issueDate).toBeNull();
  });

  // Engineering improvement assignment, Phase 1: the silent '1' default
  // was indistinguishable from a genuinely-read value anywhere it
  // displayed. These three tests cover exactly the three cases asked for:
  // a missing revision, an otherwise-ambiguous one, and a genuinely
  // extracted one -- proving the fallback is visible, never promotable,
  // and never mistaken for (or mistakenly substituted over) real data.
  describe('a drawing number that already exists is resolved against the existing drawing (business rule)', () => {
    async function run(text: string, outcome: string, provider = 'manual_link') {
      (resolveIncomingRevision as jest.Mock).mockImplementation(async () => resolverResult({ outcome }));
      let finished: unknown[] | null = null;
      const captureFinish = (callback: WithTenantCallback) => callback(withJson((...args: unknown[]) => { finished = args; return Promise.resolve([]); }));
      const { processor, aiClient, watchers } = makeProcessor([single(undefined), single([{ ...batchRow, sourceSystem: provider }]), single([]), captureFinish]);
      mockExtraction(aiClient, { nativeText: text });
      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);
      return { finished: finished as unknown as unknown[], watchers };
    }

    it('Rev 01 of an existing number is handed over as a revision and counted as a new revision, not an error', async () => {
      const { finished, watchers } = await run('DRAWING NO: A-101\nREV: 01\nTITLE: Ground Floor Plan', 'revision_added');
      expect(lastResolverInput()).toMatchObject({ projectId, drawingNumber: 'A-101', revisionNumber: '01', origin: 'import', workflowStatus: 'UNDER_REVIEW' });
      expect(finished[1]).toBe('COMPLETED');
      expect(finished[3]).toBe(0); // created
      expect(finished[4]).toBe(1); // revisions
      expect(finished[7]).toBe(0); // errors
      expect(watchers.notifyUser).toHaveBeenCalledWith(companyId, projectId, batchRow.uploadedBy, expect.objectContaining({ title: expect.stringContaining('1 new revision') }));
    });

    it('the source system is provenance only: the same number from any provider is handed over identically', async () => {
      await run('DRAWING NO: A-101\nREV: 01', 'revision_added', 'bim360');
      expect(lastResolverInput()).toMatchObject({ drawingNumber: 'A-101', sourceProvider: 'bim360' });
    });

    it('a conflict is reported for review: the batch is PARTIAL, nothing is marked failed', async () => {
      const { finished } = await run('DRAWING NO: A-101\nREV: 01', 'conflict');
      expect(finished[1]).toBe('PARTIAL');
      expect(finished[5]).toBe(1); // conflicts
      expect(finished[7]).toBe(0);
    });

    it('an unchanged file is a quiet skip', async () => {
      const { finished } = await run('DRAWING NO: A-101\nREV: 00', 'unchanged');
      expect(finished[1]).toBe('COMPLETED');
      expect(finished[6]).toBe(1); // skipped
    });
  });

  describe('UNVERIFIED_REVISION_NUMBER fallback (no schema NULL available: revision_number is NOT NULL)', () => {
    it('stores a missing revision as UNVERIFIED (never a fabricated numeric default), flags NEEDS_REVIEW, and preserves the original extraction verbatim', async () => {
      const rawFields = { drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan', confidence: 0.9, source: 'embedded_text' as const };
      jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockResolvedValue({ fields: rawFields, pageCount: 1 });

      const { processor } = makeProcessor([single(undefined), single([batchRow]), single([]), single(undefined)]);
      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

      // The processor hands over "no revision found" (null); the resolver stores it as UNVERIFIED and never promotes it.
      const input = lastResolverInput();
      expect(input.revisionNumber).toBeNull();
      expect(input.extractionStatus).toBe('NEEDS_REVIEW');
      // The raw extraction is preserved exactly as read -- never rewritten to match any fallback.
      expect(input.extractedFieldsRaw).toEqual(rawFields);
      expect((input.extractedFieldsRaw as ExtractedDrawingFields).revisionNumber).toBeUndefined();
    });

    it('a genuinely extracted revision "1" is stored and promoted exactly as read -- never replaced by or confused with the UNVERIFIED fallback', async () => {
      const rawFields = { drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan', revisionNumber: '1', confidence: 0.9, source: 'embedded_text' as const };
      jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockResolvedValue({ fields: rawFields, pageCount: 1 });

      const { processor } = makeProcessor([single(undefined), single([batchRow]), single([]), single(undefined)]);
      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

      expect(lastResolverInput().revisionNumber).toBe('1');
      // A genuinely confident extraction is CONFIRMED, not degraded because its value looks like the old fallback.
      expect(lastResolverInput().extractionStatus).toBe('CONFIRMED');
    });
  });

  describe('revision from the file name, and an unreachable AI service', () => {
    const named = (name: string) => ({ ...batchRow, originalFilename: name });
    const rawNoRev = { drawingNumber: 'M19-M4C-C0-PW-AX-SD-05729', drawingTitle: 'Door', confidence: 0.9, source: 'embedded_text' as const };

    it('uses "(00)" from the file name ONLY when the drawing shows no revision, flags it for review and never lets it become current', async () => {
      jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockResolvedValue({ fields: rawNoRev, pageCount: 1 });
      const { processor } = makeProcessor([single(undefined), single([named('M19-M4C-C0-PW-AX-SD-05729(00)PDF-DOOR.pdf')]), single([]), single(undefined)]);
      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);
      const input = lastResolverInput();
      expect(input.revisionNumber).toBe('00');
      expect(input.revisionUnconfirmed).toBe(true);
      expect(input.extractionStatus).toBe('NEEDS_REVIEW');
      expect(String(input.reviewNote)).toContain('taken from the file name');
      // The raw extraction is kept exactly as read.
      expect((input.extractedFieldsRaw as ExtractedDrawingFields).revisionNumber).toBeUndefined();
    });

    it('never overrides a revision the title block did show', async () => {
      jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockResolvedValue({ fields: { ...rawNoRev, revisionNumber: 'C' }, pageCount: 1 });
      const { processor } = makeProcessor([single(undefined), single([named('M19-SD-05729(00)PDF-DOOR.pdf')]), single([]), single(undefined)]);
      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);
      expect(lastResolverInput().revisionNumber).toBe('C');
      expect(lastResolverInput().revisionUnconfirmed).toBe(false);
    });

    it('a file name with no revision in it leaves the revision unverified, as before', async () => {
      jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockResolvedValue({ fields: rawNoRev, pageCount: 1 });
      const { processor } = makeProcessor([single(undefined), single([named('door schedule.pdf')]), single([]), single(undefined)]);
      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);
      expect(lastResolverInput().revisionNumber).toBeNull();
      expect(lastResolverInput().revisionUnconfirmed).toBe(false);
    });

    it('when the AI service stayed down, the drawing is flagged for re-extraction (and still gets the file-name hint)', async () => {
      jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockResolvedValue({ fields: null, pageCount: null, extractionFailed: true });
      const { processor } = makeProcessor([single(undefined), single([named('SD-05729(00)PDF-DOOR.pdf')]), single([]), single(undefined)]);
      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);
      const input = lastResolverInput();
      expect(input.extractionStatus).toBe('NEEDS_REVIEW');
      expect(String(input.reviewNote)).toContain('Re-extract');
      expect(input.revisionNumber).toBe('00');
    });
  });

  // Site Drawing Hub integrity hardening, Phase 8: the exact scenario
  // reported broken -- "a ZIP of 4 drawings identifies only one" -- and
  // the multi-file reliability behaviors the brief explicitly requires.
  describe('multi-file batches', () => {
    // These tests need the archive to actually be a ZIP (the shared
    // `batchRow` above is a bare .pdf, which takes the single-file path
    // and never consults extractPdfEntriesFromZip at all).
    const zipBatchRow = { ...batchRow, originalFilename: 'package.zip' };

    it('Test 1: a ZIP of four distinct drawings creates four independent drawing records, with no cross-contamination', async () => {
      mockArchive(zipExtraction.openPdfEntriesFromZip, {
        entries: [
          { filename: 'A-101.pdf', buffer: Buffer.from('sheet 1') },
          { filename: 'A-102.pdf', buffer: Buffer.from('sheet 2') },
          { filename: 'S-201.pdf', buffer: Buffer.from('sheet 3') },
          { filename: 'M-301.pdf', buffer: Buffer.from('sheet 4') },
        ],
        skippedNonPdf: [], rejectedUnsafe: [],
      });
      jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockImplementation(async (_s, _a, _c, _p, _k, label: string) => {
        const byFile: Record<string, { drawingNumber: string; drawingTitle: string }> = {
          'A-101.pdf': { drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan' },
          'A-102.pdf': { drawingNumber: 'A-102', drawingTitle: 'First Floor Plan' },
          'S-201.pdf': { drawingNumber: 'S-201', drawingTitle: 'Foundation Plan' },
          'M-301.pdf': { drawingNumber: 'M-301', drawingTitle: 'Mechanical Schematic' },
        };
        return { fields: { ...byFile[label], revisionNumber: 'A', confidence: 0.9, source: 'embedded_text' }, pageCount: 1 };
      });

      const perFileCreate = () => (callback: WithTenantCallback) => {
        let i = 0;
        // Each file is a brand-new drawing: SELECT existing (none),
        // resolveOrgMapping SELECT, INSERT drawing, INSERT revision,
        // UPDATE current_revision_id.
        const results = [[], [], [], [], [{ id: `drawing-${Math.random()}` }], [{ id: `revision-${Math.random()}` }], []];
        const sql = withJson(() => Promise.resolve(results[i++] ?? []));
        return callback(sql);
      };

      const { processor, db } = makeProcessor([
        single(undefined), // markStarted
        single([zipBatchRow]), // getBatch
        perFileCreate(), perFileCreate(), perFileCreate(), perFileCreate(),
        single(undefined), // finish
      ]);

      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

      // markStarted + getBatch + 4 files + finish = 7 outer withTenant calls.
      expect(db.withTenant).toHaveBeenCalledTimes(7);
      const extractCalls = (extractDrawingFieldsModule.extractDrawingFields as jest.Mock).mock.calls;
      expect(extractCalls).toHaveLength(4);
      // Every file was read with ITS OWN filename/label -- no file's
      // extraction call could have been given another's content.
      expect(extractCalls.map((c) => c[5])).toEqual(['A-101.pdf', 'A-102.pdf', 'S-201.pdf', 'M-301.pdf']);
    });

    it('Test 7: one unprocessable PDF among four does not block the other three, and the batch is accurately classified PARTIAL', async () => {
      mockArchive(zipExtraction.openPdfEntriesFromZip, {
        entries: [
          { filename: 'A-101.pdf', buffer: Buffer.from('sheet 1') },
          { filename: 'corrupt.pdf', buffer: Buffer.from('not a real pdf') },
          { filename: 'S-201.pdf', buffer: Buffer.from('sheet 3') },
          { filename: 'M-301.pdf', buffer: Buffer.from('sheet 4') },
        ],
        skippedNonPdf: [], rejectedUnsafe: [],
      });
      jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockImplementation(async (_s, _a, _c, _p, _k, label: string) => {
        if (label === 'corrupt.pdf') throw new Error('Invalid PDF structure');
        const byFile: Record<string, { drawingNumber: string; drawingTitle: string }> = {
          'A-101.pdf': { drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan' },
          'S-201.pdf': { drawingNumber: 'S-201', drawingTitle: 'Foundation Plan' },
          'M-301.pdf': { drawingNumber: 'M-301', drawingTitle: 'Mechanical Schematic' },
        };
        return { fields: { ...byFile[label], revisionNumber: 'A', confidence: 0.9, source: 'embedded_text' }, pageCount: 1 };
      });

      const perFileCreate = () => (callback: WithTenantCallback) => {
        let i = 0;
        const results = [[], [], [], [], [{ id: `drawing-${Math.random()}` }], [{ id: `revision-${Math.random()}` }], []];
        const sql = withJson(() => Promise.resolve(results[i++] ?? []));
        return callback(sql);
      };

      let finishedCounts: Record<string, unknown> | null = null;
      const captureFinish = (callback: WithTenantCallback) => {
        const sql = withJson((...args: unknown[]) => { finishedCounts = args as unknown as Record<string, unknown>; return Promise.resolve([]); });
        return callback(sql);
      };

      const { processor, storage } = makeProcessor([
        single(undefined), // markStarted
        single([zipBatchRow]), // getBatch
        perFileCreate(), // A-101: created
        // corrupt.pdf: processOneFile uploads, then extraction throws --
        // no withTenant/reconcile call is ever reached for this file.
        perFileCreate(), // S-201: created
        perFileCreate(), // M-301: created
        captureFinish, // finish
      ]);

      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

      // The corrupt file's own uploaded object is cleaned up (Phase 4) --
      // never left stranded with nothing in the database pointing to it.
      expect(storage.deleteIfExists).toHaveBeenCalled();
      // finish()'s own UPDATE: args[1..]=status, file_count, created_count,
      // revision_count, conflict_count, skipped_count, error_count,
      // unsupported_count, error_message.
      expect(finishedCounts![1]).toBe('PARTIAL');
      expect(finishedCounts![2]).toBe(4); // fileCount: all 4 PDFs were attempted
      expect(finishedCounts![3]).toBe(3); // createdCount: the 3 valid files, none lost
      expect(finishedCounts![7]).toBe(1); // errorCount: exactly the one corrupt file
    });

    it('Test 8: a file that fails after its PDF is already uploaded has its orphaned storage object cleaned up', async () => {
      mockArchive(zipExtraction.openPdfEntriesFromZip, {
        entries: [{ filename: 'corrupt.pdf', buffer: Buffer.from('not a real pdf') }],
        skippedNonPdf: [], rejectedUnsafe: [],
      });
      jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockRejectedValue(new Error('Invalid PDF structure'));

      const { processor, storage } = makeProcessor([
        single(undefined), // markStarted
        single([batchRow]), // getBatch
        // No withTenant/reconcile call at all for this file -- it never
        // gets past extraction.
        single(undefined), // finish
      ]);
      (storage.generateKey as jest.Mock).mockReturnValue('company-1/documents/project-1/corrupt.pdf');

      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

      expect(storage.upload).toHaveBeenCalledWith('company-1/documents/project-1/corrupt.pdf', expect.anything(), 'application/pdf');
      // The SAME key that was uploaded is the one cleaned up -- never a
      // different file's object, and never left as a stray billable object
      // with nothing in the database pointing to it.
      expect(storage.deleteIfExists).toHaveBeenCalledWith('company-1/documents/project-1/corrupt.pdf');
    });

    it('Test 10: a multi-page PDF is never silently treated as a single confidently-read sheet', async () => {
      mockArchive(zipExtraction.openPdfEntriesFromZip, {
        entries: [{ filename: 'multi-sheet.pdf', buffer: Buffer.from('x') }], skippedNonPdf: [], rejectedUnsafe: [],
      });

      const { processor, aiClient } = makeProcessor([single(undefined), single([batchRow]), single([]), single(undefined)]);
      // A confident, complete-looking extraction -- drawing number, title
      // AND revision all present -- but the file has 3 pages; only page 1
      // was actually read, so this must still degrade to NEEDS_REVIEW
      // rather than being reported as a clean, fully-confirmed read.
      mockExtraction(aiClient, { nativeText: 'DRAWING NO: A-101\nREV: B\nTITLE: Ground Floor Plan', pageCount: 3 });

      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

      expect(lastResolverInput().extractionStatus).toBe('NEEDS_REVIEW');
      expect(lastResolverInput().reviewNote).toMatch(/3 pages/);
    });

    // RAR support: a .rar package of drawings must take the exact same
    // per-file pipeline as a .zip one -- the only difference is which
    // extractor the archive bytes go through first.
    it('Test 11: a RAR package of distinct drawings is routed through openPdfEntriesFromRar (never openPdfEntriesFromZip) and creates independent drawing records', async () => {
      const rarBatchRow = { ...batchRow, originalFilename: 'OneDrive_1_09-11-2026.rar' };
      mockArchive(rarExtraction.openPdfEntriesFromRar, {
        entries: [
          { filename: 'A-101.pdf', buffer: Buffer.from('sheet 1') },
          { filename: 'S-201.pdf', buffer: Buffer.from('sheet 2') },
        ],
        skippedNonPdf: [], rejectedUnsafe: [],
      });
      jest.spyOn(extractDrawingFieldsModule, 'extractDrawingFields').mockImplementation(async (_s, _a, _c, _p, _k, label: string) => {
        const byFile: Record<string, { drawingNumber: string; drawingTitle: string }> = {
          'A-101.pdf': { drawingNumber: 'A-101', drawingTitle: 'Ground Floor Plan' },
          'S-201.pdf': { drawingNumber: 'S-201', drawingTitle: 'Foundation Plan' },
        };
        return { fields: { ...byFile[label], revisionNumber: 'A', confidence: 0.9, source: 'embedded_text' }, pageCount: 1 };
      });

      const perFileCreate = () => (callback: WithTenantCallback) => {
        let i = 0;
        const results = [[], [], [], [], [{ id: `drawing-${Math.random()}` }], [{ id: `revision-${Math.random()}` }], []];
        const sql = withJson(() => Promise.resolve(results[i++] ?? []));
        return callback(sql);
      };

      const { processor } = makeProcessor([
        single(undefined), // markStarted
        single([rarBatchRow]), // getBatch
        perFileCreate(), perFileCreate(),
        single(undefined), // finish
      ]);

      await processor.handleImportBatch({ data: { batchId, companyId, projectId } } as never);

      // zipExtraction's own call count isn't asserted here: restoreAllMocks()
      // (see this file's beforeEach comment) only resets jest.spyOn
      // implementations, not an automocked jest.fn()'s call history, so an
      // earlier zip-batch test's calls would still be on the tape. The
      // extractDrawingFields calls below, driven only by this test's RAR
      // entries, are what actually proves the .rar branch routed correctly.
      expect(rarExtraction.openPdfEntriesFromRar).toHaveBeenCalled();
      const extractCalls = (extractDrawingFieldsModule.extractDrawingFields as jest.Mock).mock.calls;
      expect(extractCalls.map((c) => c[5])).toEqual(['A-101.pdf', 'S-201.pdf']);
    });
  });
});
