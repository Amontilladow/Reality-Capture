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

/**
 * The status and { data: null, error } body for any thrown value: the one error
 * shape every endpoint returns, also used by the streaming endpoints that write
 * their own response. A server error never shows its raw text.
 */
export function toErrorResponse(exception: unknown, requestId?: string): { status: number; body: { data: null; error: Record<string, unknown> } } {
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

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx    = host.switchToHttp();
    const res    = ctx.getResponse<Response>();
    const req    = ctx.getRequest<Request>();
    const reqId  = req.headers['x-request-id'] as string | undefined;

    const { status, body } = toErrorResponse(exception, reqId);

    // Don't log 4xx as errors: they're expected client mistakes
    if (status >= 500) {
      this.logger.error(`[${req.method}] ${req.url} -> ${status}`, exception instanceof Error ? exception.stack : String(exception));
    }

    res.status(status).json(body);
  }
}