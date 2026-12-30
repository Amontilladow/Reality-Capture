// Must stay the first import; see tracing.ts.
import './tracing';
import { API_PREFIX } from './config/api-prefix';
import { corsDecision } from './config/allowed-origins';
import { NestFactory, Reflector } from '@nestjs/core';
import { ValidationPipe, ClassSerializerInterceptor, Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn', 'log', 'debug'],
    // Keeps the unparsed body on req.rawBody alongside the parsed JSON;
    // Stripe webhook signature verification (subscription.service.ts) is an
    // HMAC over the exact bytes Stripe sent, which re-serialized JSON breaks.
    rawBody: true,
  });

  const configService = app.get(ConfigService);
  const port = configService.getOrThrow<number>('app.port');
  const nodeEnv = configService.getOrThrow<string>('app.nodeEnv');

  // ── Global prefix ────────────────────────────────────────────────────────
  app.setGlobalPrefix(API_PREFIX);

  // Render terminates TLS and proxies every request through exactly one
  // internal hop before it reaches this container. Without this, Express's
  // req.ip is Render's proxy address for every request, not the real
  // client; which silently turns the per-client ThrottlerGuard rate
  // limits (app.module.ts) into one shared bucket across all users, and
  // makes the IP logged at login/refresh (auth.controller.ts) useless.
  // Trusting exactly one hop (not `true`, which would trust an
  // attacker-supplied X-Forwarded-For chain of any length) is the correct,
  // minimal fix for this single-reverse-proxy topology.
  app.set('trust proxy', 1);

  // Parses the Cookie request header into req.cookies; needed to read the
  // httpOnly refresh-token cookie the web SPA relies on (see auth.controller.ts).
  // Setting a cookie on the response (res.cookie()) needs no middleware;
  // this is only for reading one back on a later request.
  app.use(cookieParser());

  // gzip/deflate for API responses (JSON list endpoints compress ~5-10x).
  // Server-Sent Events are excluded: compression buffers output until a
  // chunk threshold, which would hold back streamed AI tokens. Bodies under
  // 1 KB aren't worth the CPU.
  app.use(
    compression({
      threshold: 1024,
      filter: (req, res) => {
        const type = String(res.getHeader('Content-Type') ?? '');
        if (type.includes('text/event-stream')) return false;
        return compression.filter(req, res);
      },
    }),
  );

  // ── Security headers ────────────────────────────────────────────────────
  // HSTS, X-Content-Type-Options, X-Frame-Options, etc. CSP and COEP are off:
  // this is a pure JSON API (the SPA is a separate static site) that also
  // serves the Swagger UI's inline scripts/styles in non-production, and
  // nothing here embeds or is embedded by another origin.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // ── CORS ─────────────────────────────────────────────────────────────────
  // ALLOWED_ORIGINS keep full access; moe.m4os.com may only read the public owner profile, without credentials.
  const allowedOrigins = configService.getOrThrow<string[]>('app.allowedOrigins');
  app.enableCors((req: { headers: { origin?: string }; url?: string; originalUrl?: string }, cb) => {
    const decision = corsDecision(req.headers.origin, req.originalUrl ?? req.url ?? '', allowedOrigins);
    cb(null, {
      origin: decision.origin,
      credentials: decision.credentials,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID', 'X-Source'],
    });
  });

  // ── Global validation pipe ───────────────────────────────────────────────
  // Strips unknown properties, validates all DTOs, provides field-level errors
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,           // strip unknown properties
      forbidNonWhitelisted: true, // throw on unknown properties
      transform: true,           // auto-transform types (string → number etc)
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // ── Class serializer (handles @Exclude, @Expose decorators) ─────────────
  app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));

  // ── Swagger (disabled in production) ────────────────────────────────────
  if (nodeEnv !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('M4OS™ Reality Capture API')
      .setDescription('Architecture Specification v1.1 — Phase 1')
      .setVersion('1.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
      .addApiKey({ type: 'apiKey', name: 'X-API-Key', in: 'header' }, 'api-key')
      .addTag('auth', 'Authentication and session management')
      .addTag('projects', 'Project hierarchy management')
      .addTag('captures', 'Reality capture operations')
      .addTag('issues', 'Issue tracking and defect management')
      .addTag('bim', 'BIM model and element management')
      .addTag('documents', 'Construction document integration')
      .addTag('audit', 'Audit log access and export')
      .addTag('subscription', 'Subscription and billing management')
      .addTag('public-api', 'API-key-authenticated read endpoints and key management for external integrations')
      .addTag('webhooks', 'Outbound webhook endpoint management (issue created/status changed, capture uploaded)')
      .build();

    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });

    logger.log(`Swagger UI available at http://localhost:${port}/api/docs`);
  }

  // ── Shutdown hooks ───────────────────────────────────────────────────────
  app.enableShutdownHooks();

  await app.listen(port);
  logger.log(`M4OS API running on port ${port} [${nodeEnv}]`);
}

bootstrap().catch((error: unknown) => {
  new Logger('Bootstrap').error('Failed to start application', error);
  process.exit(1);
});
