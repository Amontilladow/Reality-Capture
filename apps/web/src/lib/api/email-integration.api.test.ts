import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn(), apiGetWithMeta: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn() }));
vi.mock('axios', () => ({ default: { put: vi.fn() } }));

import axios from 'axios';
import { apiDelete, apiGet, apiGetWithMeta, apiPost } from './client';
import * as email from './email-integration.api';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiGet).mockResolvedValue('get-result');
  vi.mocked(apiPost).mockResolvedValue('post-result');
  vi.mocked(apiDelete).mockResolvedValue('del-result');
  vi.mocked(apiGetWithMeta).mockResolvedValue({ data: [], meta: undefined });
});

describe('email-integration.api provider endpoints', () => {
  it.each([
    ['outlook', email.getOutlookStatus, email.getOutlookAuthorizeUrl, email.testOutlookConnection, email.disconnectOutlook],
    ['gmail', email.getGmailStatus, email.getGmailAuthorizeUrl, email.testGmailConnection, email.disconnectGmail],
  ] as const)('%s: status, authorize URL, test and disconnect', async (provider, status, authorize, test, disconnect) => {
    await expect(status()).resolves.toBe('get-result');
    expect(apiGet).toHaveBeenLastCalledWith(`/email-integration/${provider}/status`);
    await authorize();
    expect(apiGet).toHaveBeenLastCalledWith(`/email-integration/${provider}/authorize-url`);
    await expect(test()).resolves.toBe('post-result');
    expect(apiPost).toHaveBeenLastCalledWith(`/email-integration/${provider}/test`);
    await expect(disconnect()).resolves.toBe('del-result');
    expect(apiDelete).toHaveBeenLastCalledWith(`/email-integration/${provider}`);
  });
});

describe('email-integration.api project emails', () => {
  it('sends an email to the project emails endpoint', async () => {
    const payload = { provider: 'microsoft', to: ['a@x.com'], subject: 'Hi', bodyText: 'Body', idempotencyKey: 'k1' } as email.SendEmailPayload;
    await email.sendEmail('p1', payload);
    expect(apiPost).toHaveBeenCalledWith('/projects/p1/emails', payload);
  });

  it('lists sent and automatic emails with filters', async () => {
    await email.listEmailMessages('p1', { page: 2, relatedRecordType: 'rfi', relatedRecordId: 'r1' } as never);
    expect(apiGetWithMeta).toHaveBeenCalledWith('/projects/p1/emails', { params: { page: 2, relatedRecordType: 'rfi', relatedRecordId: 'r1' } });
    await email.listAutomaticEmails('p1', { relatedRecordType: 'issue' });
    expect(apiGet).toHaveBeenCalledWith('/projects/p1/emails/automatic', { params: { relatedRecordType: 'issue' } });
  });

  it('uploads an attachment and returns its storage key, name and type without a register call', async () => {
    vi.mocked(apiPost).mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'mail/k1' });
    vi.mocked(axios.put).mockResolvedValue({} as never);
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    await expect(email.uploadEmailAttachment('p1', file)).resolves.toEqual({ storageKey: 'mail/k1', filename: 'notes.txt', contentType: 'text/plain' });
    expect(apiPost).toHaveBeenCalledTimes(1);
    expect(apiPost).toHaveBeenCalledWith('/projects/p1/emails/attachments/upload-url', { filename: 'notes.txt', sizeBytes: 5 });
    expect(axios.put).toHaveBeenCalledWith('https://s3.example/put', file, expect.objectContaining({ headers: { 'Content-Type': 'text/plain' } }));
  });

  it('falls back to the generic binary type for a file with no type', async () => {
    vi.mocked(apiPost).mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'mail/k2' });
    vi.mocked(axios.put).mockResolvedValue({} as never);
    const result = await email.uploadEmailAttachment('p1', new File(['x'], 'blob.bin'));
    expect(result.contentType).toBe('application/octet-stream');
  });
});
