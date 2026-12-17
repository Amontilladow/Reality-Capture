import { Injectable, NestMiddleware, PayloadTooLargeException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

// LiveKit signs its webhooks over the exact bytes it sends, and sends them as `application/webhook+json`. Express'
// JSON parser (and so Nest's `rawBody: true`) only handles `application/json`, so for this one route the body would
// arrive unread and every real webhook would be rejected. This reads the raw bytes for that route only; the
// signature check in LivekitService then runs over them. Bodies are capped well above a real event (about 1 KB).
export const LIVEKIT_WEBHOOK_MAX_BYTES = 256 * 1024;

@Injectable()
export class LivekitRawBodyMiddleware implements NestMiddleware {
  use(req: Request & { rawBody?: Buffer }, _res: Response, next: NextFunction): void {
    if (req.rawBody) return next();
    const chunks: Buffer[] = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk: Buffer) => {
      if (failed) return;
      size += chunk.length;
      if (size > LIVEKIT_WEBHOOK_MAX_BYTES) { failed = true; next(new PayloadTooLargeException()); return; }
      chunks.push(chunk);
    });
    req.on('end', () => { if (failed) return; req.rawBody = Buffer.concat(chunks); next(); });
    req.on('error', (e) => { if (!failed) { failed = true; next(e); } });
  }
}
