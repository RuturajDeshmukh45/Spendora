import type { NextFunction, Request, Response } from 'express';
import {
  ERROR_CODES,
  ROLE_PERMISSIONS,
  type CurrencyCode,
  type DateFormatOption,
  type Permission,
  type RoleName,
  type UserProfile,
} from '@spendora/shared';
import type { DatabaseClient } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { hashToken, timingSafeEquals } from '../lib/security.js';

export const SESSION_COOKIE_NAME = 'spendora_session';
export const CSRF_COOKIE_NAME = 'spendora_csrf';

interface SessionRow {
  session_id: string;
  csrf_token_hash: string;
  user_id: string;
  email: string;
  full_name: string;
  role_name: RoleName;
  permissions: Permission[];
  status: 'active' | 'disabled';
  preferred_currency: CurrencyCode;
  timezone: string;
  date_format: DateFormatOption;
  user_created_at: Date;
  user_updated_at: Date;
}

export function createAuthMiddleware(db: DatabaseClient) {
  async function resolveSession(req: Request): Promise<void> {
    if (req.auth) return;
    const rawToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    if (!rawToken) return;

    const tokenHash = hashToken(rawToken);
    const res = await db.query<SessionRow>(
      `SELECT
         s.id AS session_id,
         s.csrf_token_hash,
         u.id AS user_id,
         u.email,
         u.full_name,
         r.name AS role_name,
         r.permissions,
         u.status,
         u.preferred_currency,
         u.timezone,
         u.date_format,
         u.created_at AS user_created_at,
         u.updated_at AS user_updated_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       INNER JOIN roles r ON r.id = u.role_id
       WHERE s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > NOW()`,
      [tokenHash],
    );

    const row = res.rows[0];
    if (!row || row.status !== 'active') {
      return;
    }

    const user: UserProfile = {
      id: row.user_id,
      email: row.email,
      fullName: row.full_name,
      role: row.role_name,
      permissions:
        Array.isArray(row.permissions) && row.permissions.length > 0
          ? row.permissions
          : ROLE_PERMISSIONS[row.role_name],
      status: row.status,
      preferredCurrency: row.preferred_currency,
      timezone: row.timezone,
      dateFormat: row.date_format,
      createdAt: new Date(row.user_created_at).toISOString(),
      updatedAt: new Date(row.user_updated_at).toISOString(),
    };

    req.auth = {
      user,
      sessionId: row.session_id,
      csrfTokenHash: row.csrf_token_hash,
    };
  }

  async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
    try {
      await resolveSession(req);
      if (!req.auth) {
        return next(
          new AppError(
            401,
            ERROR_CODES.UNAUTHORIZED,
            'Authentication is required to access this resource.',
          ),
        );
      }
      next();
    } catch (err) {
      next(err);
    }
  }

  function requireCsrf(req: Request, _res: Response, next: NextFunction): void {
    const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
    if (safeMethods.has(req.method.toUpperCase())) {
      return next();
    }

    if (!req.auth) {
      return next(
        new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Authentication required.'),
      );
    }

    const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
    const csrfHeader = req.header('x-csrf-token');

    if (!csrfCookie || !csrfHeader || !timingSafeEquals(csrfCookie, csrfHeader)) {
      return next(
        new AppError(403, ERROR_CODES.CSRF_INVALID, 'Invalid or missing CSRF token.'),
      );
    }

    const headerHash = hashToken(csrfHeader);
    if (!timingSafeEquals(headerHash, req.auth.csrfTokenHash)) {
      return next(
        new AppError(403, ERROR_CODES.CSRF_INVALID, 'CSRF token verification failed.'),
      );
    }

    next();
  }

  function requirePermission(permission: Permission) {
    return (req: Request, _res: Response, next: NextFunction): void => {
      if (!req.auth) {
        return next(
          new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Authentication required.'),
        );
      }
      if (!req.auth.user.permissions.includes(permission)) {
        return next(
          new AppError(
            403,
            ERROR_CODES.FORBIDDEN,
            'You do not have permission to perform this action.',
          ),
        );
      }
      next();
    };
  }

  return {
    resolveSession,
    requireAuth,
    requireCsrf,
    requirePermission,
  };
}
