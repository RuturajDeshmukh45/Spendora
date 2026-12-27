import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import {
  ERROR_CODES,
  type ApiErrorDetail,
  type ApiErrorResponse,
  type ErrorCode,
} from '@spendora/shared';
import { logger } from './logger.js';

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: ApiErrorDetail[],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function formatZodErrors(err: ZodError): ApiErrorDetail[] {
  return err.issues.map((issue) => ({
    field: issue.path.join('.') || 'body',
    issue: issue.message,
  }));
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const requestId = req.requestId ?? 'req_unknown';

  if (err instanceof AppError) {
    const body: ApiErrorResponse = {
      error: {
        code: err.code,
        message: err.message,
        requestId,
        ...(err.details ? { details: err.details } : {}),
      },
    };
    res.status(err.statusCode).json(body);
    return;
  }

  if (err instanceof ZodError) {
    const body: ApiErrorResponse = {
      error: {
        code: ERROR_CODES.VALIDATION_ERROR,
        message: 'Please check the submitted fields.',
        requestId,
        details: formatZodErrors(err),
      },
    };
    res.status(400).json(body);
    return;
  }

  // Handle PostgreSQL unique / foreign key violations without leaking SQL details
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const pgCode = String((err as { code?: unknown }).code);
    if (pgCode === '23505') {
      res.status(409).json({
        error: {
          code: ERROR_CODES.CONFLICT,
          message: 'A matching record already exists.',
          requestId,
        },
      } satisfies ApiErrorResponse);
      return;
    }
    if (pgCode === '23503') {
      res.status(400).json({
        error: {
          code: ERROR_CODES.VALIDATION_ERROR,
          message: 'Referenced resource does not exist or cannot be removed while in use.',
          requestId,
        },
      } satisfies ApiErrorResponse);
      return;
    }
  }

  logger.error(
    {
      requestId,
      traceId: req.traceId,
      errName: err instanceof Error ? err.name : 'UnknownError',
      errMessage: err instanceof Error ? err.message : 'Unexpected failure',
    },
    'Unhandled API error',
  );

  res.status(500).json({
    error: {
      code: ERROR_CODES.INTERNAL_ERROR,
      message: 'An unexpected error occurred. Please try again later.',
      requestId,
    },
  } satisfies ApiErrorResponse);
}
