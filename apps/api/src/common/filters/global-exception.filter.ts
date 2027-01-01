import {
  ExceptionFilter, Catch, ArgumentsHost,
  HttpException, HttpStatus, Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

const STATUS_CODE_FALLBACK: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'TOO_MANY_REQUESTS',
  500: 'INTERNAL_ERROR',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
};

// ApiError.message is a string. ValidationPipe's BadRequestException carries
// one message per failed constraint as a string[]; joining here keeps every
// client (web apiErrorMessage, mobile) on the one documented shape.
function toMessage(message: unknown): unknown {
  return Array.isArray(message) ? message.join('; ') : message;
}

/** Maps Postgres 23503 (foreign key) and 23514 (check) refusals to a 409 and a malformed id to a 400, in plain words, never the raw Postgres text; null for anything else. */
export function dbConflict(exception: unknown): HttpException | null {
  if (!exception || typeof exception !== 'object') return null;
  const e = exception as { name?: string; message?: string; code?: unknown; table_name?: unknown; detail?: unknown };
  if (e.name !== 'PostgresError') return null;
  const fromDetail = typeof e.detail === 'string' ? /referenced from table "([^"]+)"/.exec(e.detail)?.[1] : undefined;
  const table = (fromDetail ?? (typeof e.table_name === 'string' ? e.table_name : '')).replace(/_/g, ' ').trim();
  if (e.code === '23503') {
    const message = fromDetail
      ? `This can't be deleted because other records still use it${table ? ` (${table})` : ''}. Remove or move those first.`
      : `This refers to a record that no longer exists${table ? ` (${table})` : ''}. Refresh the page and try again.`;
    return new HttpException({ code: 'IN_USE', message }, HttpStatus.CONFLICT);
  }
  if (e.code === '23514') {
    return new HttpException({
      code: 'CONFLICT',
      message: `This change was refused because it would leave ${table ? `a ${table.replace(/s$/, '')} record` : 'a record'} incomplete. Nothing was changed.`,
    }, HttpStatus.CONFLICT);
  }
  // Only an id: any other unreadable value (22P02) is our own mistake and stays a 500.
  if (e.code === '22P02' && e.message?.includes('syntax for type uuid')) {
    return new HttpException({ code: 'BAD_REQUEST', message: 'This request contains an id that is not valid. Check the link and try again.' }, HttpStatus.BAD_REQUEST);
  }
  return null;
}

/**
 * The status and { data: null, error } body for any thrown value: the one error
 * shape every endpoint returns, also used by the streaming endpoints that write
 * their own response. A server error never shows its raw text.
 */
export function toErrorResponse(rawException: unknown, requestId?: string): { status: number; body: { data: null; error: Record<string, unknown> } } {
  const exception = dbConflict(rawException) ?? rawException;
  const status = exception instanceof HttpException
    ? exception.getStatus()
    : HttpStatus.INTERNAL_SERVER_ERROR;

  const exceptionResponse = exception instanceof HttpException
    ? exception.getResponse()
    : null;

  // new HttpException('text', status) carries its message as a plain string.
  const stringMessage = typeof exceptionResponse === 'string' && status < 500 ? exceptionResponse : null;
  const obj = typeof exceptionResponse === 'object' && exceptionResponse !== null ? exceptionResponse as Record<string, unknown> : null;

  return {
    status,
    body: {
      data: null,
      error: {
        code: obj && 'code' in obj ? obj.code : (STATUS_CODE_FALLBACK[status] ?? 'INTERNAL_ERROR'),
        message: obj && 'message' in obj ? toMessage(obj.message) : stringMessage ?? 'An unexpected error occurred.',
        ...(obj && 'details' in obj ? { details: obj.details } : {}),
        requestId,
      },
    },
  };
}

// Invitation and sign-up links carry their secret in the query string; it must not reach the logs.
export function loggableUrl(url: string): string {
  return url.replace(/([?&](?:token|code)=)[^&]*/gi, '$1[redacted]');
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx    = host.switchToHttp();
    const res    = ctx.getResponse<Response>();
    const req    = ctx.getRequest<Request>();
    const reqId  = req.headers['x-request-id'] as string | undefined;

    const { status, body } = toErrorResponse(exception, reqId);

    // Don't log 4xx as errors: they're expected client mistakes. A database
    // refusal turned into a 4xx above is still logged, so it can be traced.
    if (status < 500 && !(exception instanceof HttpException)) {
      this.logger.warn(`[${req.method}] ${loggableUrl(req.url)} -> ${status} ${exception instanceof Error ? exception.message : String(exception)}`);
    }
    if (status >= 500) {
      this.logger.error(`[${req.method}] ${loggableUrl(req.url)} -> ${status}`, exception instanceof Error ? exception.stack : String(exception));
    }

    res.status(status).json(body);
  }
}