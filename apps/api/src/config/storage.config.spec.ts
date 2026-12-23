import storageConfig from './storage.config';

describe('storage config', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  it('defaults to a local MinIO with one-hour presigned URLs', () => {
    for (const v of ['S3_ENDPOINT', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET', 'S3_PUBLIC_URL', 'S3_PRESIGN_EXPIRES_IN']) delete process.env[v];
    expect(storageConfig()).toEqual({
      endpoint: 'http://localhost:9000', region: 'us-east-1', accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin',
      bucket: 'engineeringos', publicUrl: 'http://localhost:9000/engineeringos', presignExpiresIn: 3600,
    });
  });

  it('reads the S3 variables and parses the presign lifetime', () => {
    Object.assign(process.env, {
      S3_ENDPOINT: 'https://r2.example', S3_REGION: 'auto', S3_ACCESS_KEY_ID: 'AK', S3_SECRET_ACCESS_KEY: 'SK',
      S3_BUCKET: 'prod', S3_PUBLIC_URL: 'https://cdn.example', S3_PRESIGN_EXPIRES_IN: '900',
    });
    expect(storageConfig()).toEqual({
      endpoint: 'https://r2.example', region: 'auto', accessKeyId: 'AK', secretAccessKey: 'SK',
      bucket: 'prod', publicUrl: 'https://cdn.example', presignExpiresIn: 900,
    });
  });
});
