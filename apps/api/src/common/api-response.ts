import { HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { Catch } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { ApiSuccess } from '@lifeos/contracts';

export function createRequestId(): string {
  return `req_${randomUUID()}`;
}

export function apiSuccess<T>(data: T, requestId: string): ApiSuccess<T> {
  return {
    data,
    meta: {
      requestId,
      createdAt: new Date().toISOString(),
    },
  };
}

/**
 * Expected API failure. The payload follows the contract error envelope:
 * { error: { code, message, requestId, details? } }.
 */
export class ApiException extends HttpException {
  constructor(
    status: number,
    code: string,
    message: string,
    requestId: string,
    details?: Record<string, unknown>,
  ) {
    super(
      {
        error: {
          code,
          message,
          requestId,
          ...(details === undefined ? {} : { details }),
        },
      },
      status,
    );
  }
}

type ReplyLike = {
  status(code: number): { send(payload: unknown): unknown };
};

function codeForStatus(status: number): string {
  switch (status) {
    case 400:
      return 'INVALID_REQUEST';
    case 401:
      return 'UNAUTHENTICATED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'RATE_LIMITED';
    default:
      return 'HTTP_ERROR';
  }
}

/**
 * Ensures all errors use the contract envelope and never leak internals.
 * ApiException payloads are passed through unchanged; other HttpExceptions are
 * normalized; unexpected exceptions become a generic INTERNAL_ERROR.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<ReplyLike>();
    let status = 500;
    let body: unknown = {
      error: {
        code: 'INTERNAL_ERROR',
        message: '服务暂时不可用。',
        requestId: createRequestId(),
      },
    };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const payload = exception.getResponse();
      if (
        typeof payload === 'object' &&
        payload !== null &&
        'error' in payload &&
        typeof (payload as { error?: unknown }).error === 'object' &&
        (payload as { error?: unknown }).error !== null
      ) {
        body = payload;
      } else {
        const message =
          typeof payload === 'object' &&
          payload !== null &&
          'message' in payload &&
          typeof (payload as { message?: unknown }).message === 'string'
            ? (payload as { message: string }).message
            : '请求未能完成。';
        body = {
          error: {
            code: codeForStatus(status),
            message,
            requestId: createRequestId(),
          },
        };
      }
    }

    response.status(status).send(body);
  }
}
