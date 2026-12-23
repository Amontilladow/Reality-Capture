import type { AuthenticatedUser } from '@engineeringos/types';
import { EmailComposerController } from './email-composer.controller';
import type { EmailComposerService } from './email-composer.service';

const stub = () => new Proxy({} as Record<string, jest.Mock>, {
  get: (t, k: string) => (t[k] ??= jest.fn(async (...args: unknown[]) => ({ from: k, args }))),
});

describe('EmailComposerController', () => {
  const u = { id: 'u1', companyId: 'c1', companyRole: 'document_controller' } as unknown as AuthenticatedUser;
  let svc: Record<string, jest.Mock>;
  let ctrl: EmailComposerController;
  beforeEach(() => {
    svc = stub();
    ctrl = new EmailComposerController(svc as unknown as EmailComposerService);
  });

  it.each([
    ['getAttachmentUploadUrl', [u, 'p1', { filename: 'a.pdf' }], 'getAttachmentUploadUrl', ['c1', 'p1', 'u1', 'document_controller', { filename: 'a.pdf' }]],
    ['listAutomatic', [u, 'p1', { relatedRecordType: 'rfi', relatedRecordId: 'r1' }], 'listAutomaticEmails', ['c1', 'u1', 'document_controller', 'p1', { relatedRecordType: 'rfi', relatedRecordId: 'r1' }]],
    ['send', [u, 'p1', { subject: 's' }], 'send', ['c1', 'u1', 'document_controller', 'p1', { subject: 's' }]],
  ] as Array<[keyof EmailComposerController, unknown[], string, unknown[]]>)('%s passes tenant, caller, role and project so the service can check access', async (method, args, svcMethod, expected) => {
    const res = await (ctrl[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    expect(svc[svcMethod]).toHaveBeenCalledWith(...expected);
    expect(res).toEqual({ data: { from: svcMethod, args: expected }, error: null });
  });

  it('list returns the email audit trail as a paginated envelope', async () => {
    svc.listMessages.mockResolvedValueOnce({ data: [{ id: 'e1' }], page: 1, perPage: 20, total: 1, totalPages: 1 });
    const q = { page: 1, relatedRecordType: 'rfi' } as never;
    expect(await ctrl.list(u, 'p1', q)).toEqual({ data: [{ id: 'e1' }], meta: { page: 1, perPage: 20, total: 1, totalPages: 1 }, error: null });
    expect(svc.listMessages).toHaveBeenCalledWith('c1', 'u1', 'document_controller', 'p1', q);
  });
});
