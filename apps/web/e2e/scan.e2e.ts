import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';
import { expect, openAs, PROJECT_A, test } from './app';

const require = createRequire(import.meta.url);
const scan = `/projects/${PROJECT_A}/scan`;

// A synthetic photo of an English and Arabic form lying a little askew on a dark desk.
async function photoOfForm(page: Page, title = 'SITE INSPECTION REPORT'): Promise<Buffer> {
  const font = readFileSync(require.resolve('@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff2')).toString('base64');
  const sheet = await page.context().newPage();
  await sheet.setViewportSize({ width: 1200, height: 1600 });
  await sheet.setContent(`<style>
    @font-face { font-family: A; src: url(data:font/woff2;base64,${font}); }
    body { margin: 0; height: 1600px; background: #2b2622; display: grid; place-items: center; font-family: sans-serif; color: #111; }
    div { width: 900px; height: 1270px; background: #fbfaf6; padding: 60px; box-sizing: border-box; transform: rotate(2.5deg); font-size: 44px; line-height: 2; }
    p { margin: 0; } .ar { direction: rtl; font-family: A; }
  </style><div><p><b>${title}</b></p><p>Concrete pour completed</p><p>Reinforcement checked today</p>
  <p class="ar">تقرير فحص الموقع</p><p class="ar">تم صب الخرسانة بنجاح</p></div>`);
  await sheet.evaluate(() => document.fonts.ready);
  const shot = await sheet.screenshot({ type: 'jpeg', quality: 92 });
  await sheet.close();
  return shot;
}

async function textOf(file: string): Promise<{ pages: number; text: string }> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(file)) }).promise;
  let text = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    text += content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('');
  }
  return { pages: doc.numPages, text: text.replace(/\s+/g, ' ') };
}

test('a scanned form becomes a searchable English and Arabic PDF and is filed in the Documents Hub', async ({ page }) => {
  test.setTimeout(150_000); // reading text is slow on a small test machine
  const number = `SYN-SCAN-${test.info().project.name}`; // the two browsers share one register
  const elsewhere: string[] = [];
  page.on('request', (r) => { if (!/^(https?:\/\/localhost|http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url())) elsewhere.push(r.url()); });

  await openAs(page, 'control@a.test', scan);
  const photo = await photoOfForm(page);
  const model = page.waitForResponse((r) => r.url().endsWith('/scan-model/v1/doccornernet_lean.bin'));
  const input = page.getByLabel('Upload photos to scan');
  await input.setInputFiles({ name: 'form.jpg', mimeType: 'image/jpeg', buffer: photo });
  const borders = page.getByRole('dialog', { name: 'Confirm borders' });
  expect((await model).status()).toBe(200); // the neural page finder, not the fallback
  await borders.getByRole('button', { name: 'Use page' }).click();
  await expect(page.getByRole('button', { name: 'Page 1' })).toBeVisible();
  await expect(page.getByText('Page edges were not found')).toBeHidden();
  await input.setInputFiles({ name: 'form-2.jpg', mimeType: 'image/jpeg', buffer: await photoOfForm(page, 'SECOND SHEET ANNEX') });
  await borders.getByRole('button', { name: 'Use page' }).click();
  await expect(borders).toBeHidden();
  await page.getByRole('button', { name: 'B&W' }).click();
  await page.getByRole('button', { name: 'Move earlier' }).click();

  await page.getByLabel('File name').fill('Inspection scan');
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF (2)' }).click();
  const download = await saved;
  if (process.env.SCAN_KEEP) await download.saveAs(`${process.env.SCAN_KEEP}/${test.info().project.name}.pdf`);
  const { pages, text } = await textOf(await download.path());
  expect(pages).toBe(2);
  // The second photo was made black and white and moved first.
  expect(text.indexOf('ANNEX')).toBeGreaterThan(-1);
  expect(text.indexOf('ANNEX')).toBeLessThan(text.indexOf('INSPECTION'));
  expect(readFileSync(await download.path()).toString('latin1').match(/\/BitsPerComponent 1 /g)).toHaveLength(1);
  expect(text).toMatch(/INSPECTION REPORT/);
  expect(text).toMatch(/Reinforcement checked/);
  // In reading order, not reversed: that is what lets someone search for the words.
  expect(text.normalize('NFKC')).toContain('الموقع');
  expect(text.normalize('NFKC')).toContain('الخرسانة');

  const images = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download images (ZIP)' }).click();
  const zip = await images;
  expect(zip.suggestedFilename()).toBe('Inspection scan.zip');
  // A real unzip tool must accept it (names, sizes and checksums).
  expect(execFileSync('unzip', ['-t', await zip.path()]).toString()).toContain('No errors detected');

  await page.getByRole('button', { name: 'Save to Documents Hub' }).click();
  const form = page.getByRole('dialog');
  await expect(form.getByText('Inspection scan.pdf')).toBeVisible();
  await form.getByLabel('Drawing number').fill(number);
  await form.getByLabel('Revision').fill('00');
  await form.getByLabel('Discipline').fill('Structural');
  await form.locator('.btn-primary').click();
  await expect(form).toBeHidden();
  await page.getByRole('link', { name: 'Open the Hub' }).click();
  await expect(page.getByText(number).filter({ visible: true }).first()).toBeVisible();

  expect(elsewhere, 'text reading must not call any third party').toEqual([]);
});

test('the camera finds the page and takes it', async ({ page }) => {
  await openAs(page, 'control@a.test', scan);
  const photo = (await photoOfForm(page)).toString('base64');
  // A still picture of the form stands in for the camera.
  await page.evaluate(async (data) => {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${data}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width; canvas.height = img.height;
    const draw = () => { canvas.getContext('2d')!.drawImage(img, 0, 0); setTimeout(draw, 100); };
    draw();
    navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(10);
  }, photo);
  await page.getByRole('button', { name: 'Scan with camera' }).click();
  const camera = page.getByRole('dialog', { name: 'Scan pages' });
  await expect(camera.getByText('Page found.', { exact: false })).toBeVisible();
  await camera.getByRole('button', { name: 'Take page' }).click();
  // The photo comes first, then its borders: four handles and the choice to keep or retake.
  const borders = page.getByRole('dialog', { name: 'Confirm borders' });
  await expect(borders.getByRole('button', { name: 'Use page' })).toBeEnabled();
  if (process.env.SCAN_KEEP) await page.screenshot({ path: `${process.env.SCAN_KEEP}/borders-${test.info().project.name}.png` });
  await borders.getByRole('button', { name: 'Retake' }).click();
  await camera.getByRole('button', { name: 'Take page' }).click();
  await borders.getByRole('button', { name: 'Use page' }).click();
  await camera.getByRole('button', { name: 'Done (1)' }).click();
  await expect(page.getByRole('button', { name: 'Page 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Adjust corners' }).click();
  await borders.getByRole('button', { name: 'Apply' }).click();
  await expect(borders).toBeHidden();
});

test('says so when the text reader cannot be downloaded, and still makes a PDF without it', async ({ page }) => {
  await page.context().route('**/ocr/v7/*.traineddata.gz', (route) => route.fulfill({ status: 404, body: 'gone' }));
  await openAs(page, 'control@a.test', scan);
  await page.getByLabel('Upload photos to scan').setInputFiles({ name: 'form.jpg', mimeType: 'image/jpeg', buffer: await photoOfForm(page) });
  await page.getByRole('dialog', { name: 'Confirm borders' }).getByRole('button', { name: 'Use page' }).click();
  await page.getByRole('button', { name: 'Download PDF (1)' }).click();
  await expect(page.getByRole('alert')).toContainText(/fetching .*traineddata/);
  await page.getByRole('checkbox', { name: 'Make text searchable (OCR)' }).uncheck();
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF (1)' }).click();
  expect((await saved).suggestedFilename()).toMatch(/\.pdf$/);
});
