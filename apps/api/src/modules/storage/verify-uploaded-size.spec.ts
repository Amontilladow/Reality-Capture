import { BadRequestException } from '@nestjs/common';
import { verifyUploadedSize } from './verify-uploaded-size';

const MB = 1024 * 1024;

function storage(size: number | null) {
  return { getObjectSize: jest.fn().mockResolvedValue(size), deleteIfExists: jest.fn().mockResolvedValue(undefined) };
}

describe('verifyUploadedSize', () => {
  it('returns the real size when within the limit and deletes nothing', async () => {
    const s = storage(2 * MB);
    await expect(verifyUploadedSize(s, 'k', 5 * MB, { noun: 'file', before: 'adding the attachment' })).resolves.toBe(2 * MB);
    expect(s.deleteIfExists).not.toHaveBeenCalled();
  });

  it('rejects a missing object without deleting', async () => {
    const s = storage(null);
    await expect(verifyUploadedSize(s, 'k', 5 * MB, { noun: 'image', before: 'saving' }))
      .rejects.toThrow(new BadRequestException('Uploaded image not found in storage. Complete the upload before saving.'));
    expect(s.deleteIfExists).not.toHaveBeenCalled();
  });

  it('deletes an oversized upload, then rejects with the limit', async () => {
    const s = storage(12.34 * MB);
    await expect(verifyUploadedSize(s, 'k', 10 * MB, { noun: 'file', before: 'x', limitFor: 'an attachment' }))
      .rejects.toThrow('Uploaded file (12.3 MB) exceeds the 10 MB limit for an attachment. The upload has been rejected and removed.');
    expect(s.deleteIfExists).toHaveBeenCalledWith('k');
  });

  it('omits "for ..." when no limitFor is given', async () => {
    await expect(verifyUploadedSize(storage(11 * MB), 'k', 10 * MB, { noun: 'screenshot', before: 'x' }))
      .rejects.toThrow('Uploaded screenshot (11.0 MB) exceeds the 10 MB limit. The upload has been rejected and removed.');
  });
});
