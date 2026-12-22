import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn(), apiGetWithMeta: vi.fn(), apiPost: vi.fn(), apiDelete: vi.fn() }));
vi.mock('axios', () => ({ default: { put: vi.fn() } }));

import axios from 'axios';
import { apiDelete, apiGet, apiGetWithMeta, apiPost } from './client';
import * as docs from './documents.api';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiGetWithMeta).mockResolvedValue({ data: [], meta: undefined });
});

describe('documents.api', () => {
  it('lists and reads documents', async () => {
    await docs.listDocuments('p1', { docType: 'drawing', discipline: 'structural', page: 1 } as never);
    expect(apiGetWithMeta).toHaveBeenCalledWith('/projects/p1/documents', { params: { docType: 'drawing', discipline: 'structural', page: 1 } });
    await docs.getDocument('p1', 'd1');
    expect(apiGet).toHaveBeenLastCalledWith('/projects/p1/documents/d1');
  });

  it('asks for an upload URL with the file name and content type', async () => {
    await docs.getDocumentUploadUrl('p1', 'plan.pdf', 'application/pdf');
    expect(apiPost).toHaveBeenCalledWith('/projects/p1/documents/upload-url', { filename: 'plan.pdf', contentType: 'application/pdf' });
  });

  it('uploads a file and creates an internal document with the metadata', async () => {
    vi.mocked(apiPost)
      .mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'docs/k1' })
      .mockResolvedValueOnce({ id: 'd9' });
    vi.mocked(axios.put).mockResolvedValue({} as never);
    const file = new File(['%PDF'], 'plan.pdf', { type: 'application/pdf' });

    await expect(docs.uploadDocumentFile('p1', file, { title: 'GA Plan', docType: 'drawing' } as never)).resolves.toEqual({ id: 'd9' });

    expect(apiPost).toHaveBeenNthCalledWith(1, '/projects/p1/documents/upload-url', { filename: 'plan.pdf', contentType: 'application/pdf' });
    expect(axios.put).toHaveBeenCalledWith('https://s3.example/put', file, expect.objectContaining({ headers: { 'Content-Type': 'application/pdf' } }));
    expect(apiPost).toHaveBeenNthCalledWith(2, '/projects/p1/documents', { title: 'GA Plan', docType: 'drawing', storageKey: 'docs/k1', source: 'internal' });
  });

  it('signs an untyped file as generic binary for both the URL request and the PUT', async () => {
    vi.mocked(apiPost)
      .mockResolvedValueOnce({ uploadUrl: 'https://s3.example/put', storageKey: 'docs/k2' })
      .mockResolvedValueOnce({ id: 'd10' });
    vi.mocked(axios.put).mockResolvedValue({} as never);
    const file = new File(['x'], 'model.rvt');
    await docs.uploadDocumentFile('p1', file, { title: 'Model' } as never);
    expect(apiPost).toHaveBeenNthCalledWith(1, '/projects/p1/documents/upload-url', { filename: 'model.rvt', contentType: 'application/octet-stream' });
    expect(axios.put).toHaveBeenCalledWith('https://s3.example/put', file, expect.objectContaining({ headers: { 'Content-Type': 'application/octet-stream' } }));
  });

  it('creates shares with options, or an empty body without them', async () => {
    await docs.createDocumentShare('p1', 'd1', { recipientEmail: 'a@x.com', expiresInDays: 3 });
    expect(apiPost).toHaveBeenLastCalledWith('/projects/p1/documents/d1/shares', { recipientEmail: 'a@x.com', expiresInDays: 3 });
    await docs.createDocumentShare('p1', 'd1');
    expect(apiPost).toHaveBeenLastCalledWith('/projects/p1/documents/d1/shares', {});
  });

  it('lists and revokes shares and reads a shared document by token', async () => {
    await docs.listDocumentShares('p1', 'd1');
    expect(apiGet).toHaveBeenLastCalledWith('/projects/p1/documents/d1/shares');
    await docs.revokeDocumentShare('p1', 'd1', 's1');
    expect(apiDelete).toHaveBeenCalledWith('/projects/p1/documents/d1/shares/s1');
    await docs.getDocumentByToken('tok');
    expect(apiGet).toHaveBeenLastCalledWith('/public/documents/tok');
  });
});
