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

  // Handle PostgreSQL connectivity / uninitialized schema / constraint violations without leaking SQL details
  const errCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : err instanceof AggregateError
        ? String((err.errors[0] as { code?: unknown } | undefined)?.code ?? '')
        : '';

  if (errCode === 'ECONNREFUSED' || errCode === 'ENOTFOUND' || errCode === '57P01') {
    res.status(503).json({
      error: {
        code: ERROR_CODES.SERVICE_UNAVAILABLE,
        message: 'Database is currently unavailable. Start PostgreSQL & Redis (docker compose up -d postgres redis) and try again.',
        requestId,
      },
    } satisfies ApiErrorResponse);
    return;
  }

  if (errCode === '42P01' || errCode === '42703') {
    res.status(503).json({
      error: {
        code: ERROR_CODES.SERVICE_UNAVAILABLE,
        message: 'Database schema is not up to date. Run "npm run migrate" and try again.',
        requestId,
      },
    } satisfies ApiErrorResponse);
    return;
  }

  if (errCode === '23505') {
    res.status(409).json({
      error: {
        code: ERROR_CODES.CONFLICT,
        message: 'A matching record already exists.',
        requestId,
      },
    } satisfies ApiErrorResponse);
    return;
  }

  if (errCode === '23503') {
    res.status(400).json({
      error: {
        code: ERROR_CODES.VALIDATION_ERROR,
        message: 'Referenced resource does not exist or cannot be removed while in use.',
        requestId,
      },
    } satisfies ApiErrorResponse);
    return;
  }

  const errMessage =
    err instanceof AggregateError
      ? err.errors.map((e) => (e as Error)?.message || (e as { code?: string })?.code).filter(Boolean).join('; ') || 'AggregateError'
      : err instanceof Error
        ? err.message
        : 'Unexpected failure';

  logger.error(
    {
      requestId,
      traceId: req.traceId,
      errName: err instanceof Error ? err.name : 'UnknownError',
      errCode,
      errMessage,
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
