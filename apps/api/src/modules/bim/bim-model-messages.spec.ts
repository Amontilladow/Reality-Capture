// What leaves the API for models whose stored messages hold technical text.
import type { Queue } from 'bull';
import { IFC_ERROR_MESSAGES, userFacingImportError, userFacingWarning } from '@engineeringos/types';
import { BimService } from './bim.service';
import type { DatabaseService } from '../../database/database.service';
import type { StorageService } from '../storage/storage.service';
import type { IssuesService } from '../issues/issues.service';

const RAW = "TypeError: Cannot read properties of undefined (reading 'expressID')\n    at Parser.parse (/app/dist/ifc-parser.service.js:88:12)";
const row = {
  id: 'm', status: 'failed', processingError: RAW, fragmentsStorageKey: null,
  warnings: [`Skipped IFCWALL 2O2Fr$t4X7Zf8NOew3FNr2: ${RAW}`, `Fragments generation/upload failed: ${RAW}`, `Provenance capture (source hash/versions) failed: ${RAW}`, RAW],
  editReport: { applied: 0, skipped: 1, outcomes: [{ index: 0, op: 'delete', guid: 'g', applied: false, message: `Could not apply: ${RAW}` }] },
};

function service(stored: Record<string, unknown>) {
  const db = { withTenant: jest.fn().mockResolvedValue([stored]) };
  return new BimService(db as unknown as DatabaseService, {} as StorageService, {} as IssuesService, {} as Queue);
}
const clean = (value: unknown) => expect(JSON.stringify(value)).not.toMatch(/TypeError|expressID|\.js:\d|\\n\s+at /);

describe('BIM model responses', () => {
  it('sanitises legacy errors in list, context, status and viewer-data responses, leaving the row alone', async () => {
    const stored = structuredClone(row);
    const svc = service(stored);
    const [listed] = await svc.getModels('c', 'p');
    clean(listed);
    expect(listed.processingError).toBe(IFC_ERROR_MESSAGES.unknown);
    expect(listed.warnings![0]).toContain('Not imported: IFCWALL with GlobalId 2O2Fr$t4X7Zf8NOew3FNr2.');
    expect(listed.warnings![1]).toContain('cannot be opened in the viewer');
    clean(await svc.setModelContext('c', 'p', 'm', {}));
    clean(await svc.getModelStatus('c', 'p', 'm'));
    clean(await svc.getModelViewerData('c', 'p', 'm'));
    expect(stored).toEqual(row);
  });

  it('keeps the explanations the importer writes now', () => {
    for (const message of Object.values(IFC_ERROR_MESSAGES)) {
      expect(userFacingImportError(message)).toBe(message);
      expect(userFacingImportError(`Saving the edits failed. ${message}`)).toBe(`Saving the edits failed. ${message}`);
    }
    const skipped = 'Not imported: IFCWALL with GlobalId abc, because its data is missing or invalid. Check this element in the authoring tool and export again.';
    expect(userFacingWarning(skipped)).toBe(skipped);
    const refused = 'None of the changes could be applied. Element abc is not in this model file.';
    expect(userFacingImportError(refused)).toBe(refused);
    clean(userFacingImportError(`None of the changes could be applied. Could not apply: ${RAW}`));
    clean(userFacingImportError(`Saving the edits failed: ${RAW}`));
    clean(userFacingWarning(`Not imported: IFCWALL with GlobalId abc, because its data could not be read. ${RAW}`));
  });

  it('says whether there is a view to open', async () => {
    const [noView] = await service({ status: 'ready', fragmentsStorageKey: null }).getModels('c', 'p');
    const [withView] = await service({ status: 'ready', fragmentsStorageKey: 'k' }).getModels('c', 'p');
    expect([noView.viewable, withView.viewable]).toEqual([false, true]);
  });
});
