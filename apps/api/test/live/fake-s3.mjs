// Minimal in-memory S3 stand-in for the live verification (path-style: /<bucket>/<key>). It honours the
// response-content-* overrides that real S3/R2 apply to presigned GETs, so the attachment behaviour is observable.
import http from 'node:http';
const store = new Map();
export function startFakeS3(port) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);
    const bucket = parts.shift(); const key = parts.join('/');
    // Browsers upload and read directly, so the real bucket has a CORS rule too.
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, PUT, HEAD', 'access-control-allow-headers': '*', 'access-control-expose-headers': 'ETag' };
    const send = (code, headers = {}, body = '') => { res.writeHead(code, { ...cors, ...headers }); res.end(body); };
    if (req.method === 'OPTIONS') return send(204);
    const notFound = () => send(404, { 'content-type': 'application/xml' }, '<Error><Code>NoSuchKey</Code></Error>');
    if (!key) return send(200);
    if (req.method === 'PUT') {
      const copySource = req.headers['x-amz-copy-source'];
      if (copySource) {
        const src = decodeURIComponent(String(copySource)).replace(/^\//, '').split('/').slice(1).join('/');
        const obj = store.get(src); if (!obj) return notFound();
        store.set(key, { body: obj.body, type: req.headers['content-type'] ?? 'application/octet-stream' });
        return send(200, { 'content-type': 'application/xml' }, '<CopyObjectResult><ETag>"fake"</ETag><LastModified>2026-12-03T00:00:00.000Z</LastModified></CopyObjectResult>');
      }
      const chunks = []; req.on('data', (c) => chunks.push(c));
      req.on('end', () => { store.set(key, { body: Buffer.concat(chunks), type: req.headers['content-type'] ?? 'application/octet-stream' }); send(200, { etag: '"fake"' }); });
      return;
    }
    const obj = store.get(key);
    if (req.method === 'HEAD') return obj ? send(200, { 'content-length': obj.body.length, 'content-type': obj.type }) : send(404);
    if (req.method === 'GET') {
      if (!obj) return notFound();
      return send(200, {
        'content-length': obj.body.length,
        'content-type': url.searchParams.get('response-content-type') ?? obj.type,
        ...(url.searchParams.get('response-content-disposition') ? { 'content-disposition': url.searchParams.get('response-content-disposition') } : {}),
      }, obj.body);
    }
    if (req.method === 'DELETE') { store.delete(key); return send(204); }
    send(405);
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r({ server, store })));
}
if (process.argv[1] === new URL(import.meta.url).pathname) startFakeS3(Number(process.env.PORT ?? 9911)).then(() => console.log('fake s3 up'));
