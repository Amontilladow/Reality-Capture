import { downloadOptionalAsset } from './download-optional-asset';

describe('downloadOptionalAsset', () => {
  it('returns the bytes, transformed when asked', async () => {
    const storage = { download: jest.fn().mockResolvedValue(Buffer.from('ab')) };
    const logger = { warn: jest.fn() };
    await expect(downloadOptionalAsset(storage, 'k', logger)).resolves.toEqual(Buffer.from('ab'));
    await expect(downloadOptionalAsset(storage, 'k', logger, async b => Buffer.concat([b, b]))).resolves.toEqual(Buffer.from('abab'));
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('leaves the asset out but logs the key and cause on failure', async () => {
    const storage = { download: jest.fn().mockRejectedValue(new Error('NoSuchKey')) };
    const logger = { warn: jest.fn() };
    await expect(downloadOptionalAsset(storage, 'c/logo.png', logger)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('Document asset c/logo.png left out: NoSuchKey');
  });

  it('also covers a failing transform', async () => {
    const storage = { download: jest.fn().mockResolvedValue(Buffer.from('x')) };
    const logger = { warn: jest.fn() };
    await expect(downloadOptionalAsset(storage, 'k', logger, async () => { throw new Error('bad image'); })).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('Document asset k left out: bad image');
  });
});
