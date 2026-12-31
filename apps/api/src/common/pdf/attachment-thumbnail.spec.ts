import sharp from 'sharp';
import { resizeAttachmentThumbnail } from './attachment-thumbnail';

const red = { r: 255, g: 0, b: 0 };
const image = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: red } });

describe('resizeAttachmentThumbnail', () => {
  it.each(['png', 'jpeg', 'gif', 'webp'] as const)('turns a %s into a JPEG of at most 900 px, uncropped', async (format) => {
    const out = await resizeAttachmentThumbnail(await image(1800, 600).toFormat(format).toBuffer());
    expect(await sharp(out).metadata()).toMatchObject({ format: 'jpeg', width: 900, height: 300 });
    const { dominant } = await sharp(out).stats();
    expect(dominant.r).toBeGreaterThan(230);
    expect(dominant.g).toBeLessThan(30);
  });

  it('does not enlarge a small image', async () => {
    const out = await resizeAttachmentThumbnail(await image(120, 80).png().toBuffer());
    expect(await sharp(out).metadata()).toMatchObject({ width: 120, height: 80 });
  });

  it('turns a sideways phone photo upright', async () => {
    const out = await resizeAttachmentThumbnail(await image(400, 200).withMetadata({ orientation: 6 }).jpeg().toBuffer());
    const meta = await sharp(out).metadata();
    expect(meta).toMatchObject({ width: 200, height: 400 });
    expect(meta.orientation ?? 1).toBe(1);
  });

  it('rejects a file that is not an image', async () => {
    await expect(resizeAttachmentThumbnail(Buffer.from('not an image'))).rejects.toThrow();
  });
});
