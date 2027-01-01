// Publishes a FORMA release to object storage: the zip, then the manifest the download page reads.
//   node scripts/publish-forma-release.mjs <package.zip> <version> [--dry-run]
// Uses the same S3_* variables as the API. Size and SHA-256 are measured from the file given.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const [file, version, flag] = process.argv.slice(2);
if (!file || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version ?? '')) {
  console.error('usage: node scripts/publish-forma-release.mjs <package.zip> <version x.y.z> [--dry-run]');
  process.exit(2);
}
const body = readFileSync(file);
if (body.subarray(0, 2).toString() !== 'PK') {
  console.error(`${file} is not a zip file`);
  process.exit(2);
}
const fileName = `FORMA_by_M4OS_${version}.zip`;
const manifest = {
  version,
  releaseDate: new Date().toISOString().slice(0, 10),
  fileName,
  key: `releases/forma/${fileName}`,
  sizeBytes: body.length,
  sha256: createHash('sha256').update(body).digest('hex'),
  requirements: [
    'Windows 10 or 11, 64-bit (built for Windows; not yet tested there)',
    'Python 3.11 or newer',
    'A current web browser',
    'For PDF calculation sheets: Microsoft Word, or LibreOffice',
    'For DWG output: AutoCAD, or ODA File Converter',
  ],
  notice: 'Review build. Results are not approved for construction until a qualified engineer has checked them.',
};
console.log(JSON.stringify(manifest, null, 2));
if (flag === '--dry-run') process.exit(0);

const env = (name, fallback) => process.env[name] ?? fallback;
const s3 = new S3Client({
  region: env('S3_REGION', 'us-east-1'),
  endpoint: env('S3_ENDPOINT', 'http://localhost:9000'),
  forcePathStyle: true,
  credentials: { accessKeyId: env('S3_ACCESS_KEY_ID', 'minioadmin'), secretAccessKey: env('S3_SECRET_ACCESS_KEY', 'minioadmin') },
});
const Bucket = env('S3_BUCKET', 'engineeringos');
await s3.send(new PutObjectCommand({ Bucket, Key: manifest.key, Body: body, ContentType: 'application/zip' }));
// The manifest goes last, so the page never points at a file that is not there yet.
await s3.send(new PutObjectCommand({ Bucket, Key: 'releases/forma/latest.json', Body: JSON.stringify(manifest), ContentType: 'application/json' }));
console.log(`Published ${fileName} to ${Bucket}`);
