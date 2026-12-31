import { Router } from 'express';
import {
  ERROR_CODES,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  changePasswordSchema,
  loginSchema,
  registerSchema,
  updatePreferencesSchema,
  uuidSchema,
  type CurrencyCode,
  type DateFormatOption,
  type RoleName,
  type UserProfile,
} from '@spendora/shared';
import { env } from '../config/env.js';
import type { DatabaseClient } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { CacheAndQueueClient } from '../lib/redis.js';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  needsPasswordRehash,
  timingSafeEquals,
  verifyPassword,
} from '../lib/security.js';
import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  createAuthMiddleware,
} from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import type { AuditService } from '../services/auditService.js';
import type { EmailDeliveryService } from '../services/emailService.js';

const OAUTH_STATE_COOKIE_NAME = 'spendora_oauth_state';

export interface GoogleUserInfo {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string | null;
  full_name: string;
  role_name: RoleName;
  permissions: readonly string[];
  status: 'active' | 'disabled';
  preferred_currency: CurrencyCode;
  timezone: string;
  date_format: DateFormatOption;
  created_at: Date;
  updated_at: Date;
}

function mapUserRow(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role_name,
    permissions:
      Array.isArray(row.permissions) && row.permissions.length > 0
        ? (row.permissions as UserProfile['permissions'])
        : ROLE_PERMISSIONS[row.role_name],
    status: row.status,
    preferredCurrency: row.preferred_currency,
    timezone: row.timezone,
    dateFormat: row.date_format,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function setSessionCookies(
  res: import('express').Response,
  sessionToken: string,
  csrfToken: string,
): void {
  const maxAgeMs = env.SESSION_TTL_HOURS * 60 * 60 * 1000;
  const secure = env.COOKIE_SECURE || env.NODE_ENV === 'production';
  const domainOpt = env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {};

  res.cookie(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeMs,
    ...domainOpt,
  });

  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeMs,
    ...domainOpt,
  });
}

function clearSessionCookies(res: import('express').Response): void {
  const secure = env.COOKIE_SECURE || env.NODE_ENV === 'production';
  const domainOpt = env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {};

  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    ...domainOpt,
  });
  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    secure,
    sameSite: 'lax',
    path: '/',
    ...domainOpt,
  });
}

async function fetchGoogleProfileFromCode(code: string): Promise<GoogleUserInfo> {
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(8000),
  });

  if (!tokenRes.ok) {
    throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Failed to exchange Google authorization code.');
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Google did not return an access token.');
  }

  const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
    signal: AbortSignal.timeout(8000),
  });

  if (!profileRes.ok) {
    throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Failed to retrieve Google user profile.');
  }

  return (await profileRes.json()) as GoogleUserInfo;
}

export function createAuthRouter(deps: {
  db: DatabaseClient;
  cache: CacheAndQueueClient;
  audit: AuditService;
  emailService?: EmailDeliveryService;
  googleProfileResolver?: (code: string) => Promise<GoogleUserInfo>;
}): Router {
  const router = Router();
  const { db, cache, audit, emailService, googleProfileResolver = fetchGoogleProfileFromCode } = deps;
  const { requireAuth, requireCsrf } = createAuthMiddleware(db);

  const authStrictLimiter = createRateLimiter(cache, {
    name: 'auth_strict',
    windowSeconds: 900, // 15 min
    maxRequests: env.NODE_ENV === 'test' ? 1000 : 15,
    keyBy: 'emailAndIp',
  });

  router.get('/providers', (_req, res) => {
    res.status(200).json({
      googleEnabled: Boolean(env.GOOGLE_CLIENT_ID.trim() && env.GOOGLE_CLIENT_SECRET.trim()),
      emailSummaryEnabled: emailService?.isConfigured() ?? false,
    });
  });

  router.get('/google', (req, res) => {
    if (!env.GOOGLE_CLIENT_ID.trim() || !env.GOOGLE_CLIENT_SECRET.trim()) {
      res.redirect(`${env.FRONTEND_URL.replace(/\/$/, '')}/?authError=google_not_configured`);
      return;
    }

    // Ensure OAuth state cookie is issued on the exact host that Google redirects back to
    try {
      const callbackUrl = new URL(env.GOOGLE_REDIRECT_URI);
      const reqHost = (req.header('x-forwarded-host') || req.header('host') || '').toLowerCase();
      if (reqHost && reqHost !== callbackUrl.host.toLowerCase()) {
        res.redirect(`${callbackUrl.origin}/api/v1/auth/google`);
        return;
      }
    } catch {
      // Ignore malformed GOOGLE_REDIRECT_URI and fall through
    }

    const state = generateOpaqueToken(24);
    const secure = env.COOKIE_SECURE || env.NODE_ENV === 'production';
    res.cookie(OAUTH_STATE_COOKIE_NAME, state, {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: '/',
      maxAge: 5 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });

    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  router.get('/google/callback', async (req, res) => {
    const frontendBase = env.FRONTEND_URL.replace(/\/$/, '');
    try {
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const cookieState = req.cookies?.[OAUTH_STATE_COOKIE_NAME] as string | undefined;

      res.clearCookie(OAUTH_STATE_COOKIE_NAME, { path: '/' });

      if (!code || !state || !cookieState || !timingSafeEquals(state, cookieState)) {
        res.redirect(`${frontendBase}/?authError=google_state_invalid`);
        return;
      }

      const googleUser = await googleProfileResolver(code);
      if (!googleUser.email || !googleUser.email_verified || !googleUser.sub) {
        res.redirect(`${frontendBase}/?authError=google_email_unverified`);
        return;
      }

      const email = googleUser.email.trim().toLowerCase();
      const displayName = (googleUser.name?.trim() || email.split('@')[0] || 'Spendora User').slice(0, 120);

      const sessionToken = generateOpaqueToken(32);
      const csrfToken = generateOpaqueToken(24);
      const tokenHash = hashToken(sessionToken);
      const csrfTokenHash = hashToken(csrfToken);

      const user = await db.withTransaction(async (tx) => {
        const existingRes = await tx.query<UserRow>(
          `SELECT u.id, u.email, u.password_hash, u.full_name, r.name AS role_name, r.permissions,
                  u.status, u.preferred_currency, u.timezone, u.date_format, u.created_at, u.updated_at
           FROM users u
           INNER JOIN roles r ON r.id = u.role_id
           WHERE u.google_sub = $1 OR u.email = $2
           LIMIT 1`,
          [googleUser.sub, email],
        );

        let userRow = existingRes.rows[0];
        let isNew = false;

        if (!userRow) {
          isNew = true;
          const roleRes = await tx.query<{ id: string }>("SELECT id FROM roles WHERE name = 'user'");
          const roleId = roleRes.rows[0]?.id;
          if (!roleId) {
            throw new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Default user role is not configured.');
          }
          const inserted = await tx.query<{ id: string }>(
            `INSERT INTO users (email, password_hash, full_name, role_id, auth_provider, google_sub, preferred_currency, timezone)
             VALUES ($1, NULL, $2, $3, 'google', $4, 'USD', 'UTC')
             RETURNING id`,
            [email, displayName, roleId, googleUser.sub],
          );
          const loaded = await tx.query<UserRow>(
            `SELECT u.id, u.email, u.password_hash, u.full_name, r.name AS role_name, r.permissions,
                    u.status, u.preferred_currency, u.timezone, u.date_format, u.created_at, u.updated_at
             FROM users u INNER JOIN roles r ON r.id = u.role_id
             WHERE u.id = $1`,
            [inserted.rows[0]!.id],
          );
          userRow = loaded.rows[0]!;
        } else {
          if (userRow.status !== 'active') {
            throw new AppError(403, ERROR_CODES.FORBIDDEN, 'This account has been disabled.');
          }
          await tx.query(
            `UPDATE users SET google_sub = COALESCE(google_sub, $1), updated_at = NOW() WHERE id = $2`,
            [googleUser.sub, userRow.id],
          );
        }

        await tx.query(
          `INSERT INTO sessions (user_id, token_hash, csrf_token_hash, user_agent, ip_address, expires_at)
           VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' hours')::interval)`,
          [
            userRow.id,
            tokenHash,
            csrfTokenHash,
            req.header('user-agent')?.slice(0, 255) ?? null,
            req.ip ?? null,
            String(env.SESSION_TTL_HOURS),
          ],
        );

        await audit.log(
          {
            actorUserId: userRow.id,
            action: isNew ? 'user.register_google' : 'user.login_google',
            resourceType: 'session',
            resourceId: userRow.id,
            requestId: req.requestId,
          },
          tx,
        );

        return mapUserRow(userRow);
      });

      setSessionCookies(res, sessionToken, csrfToken);

      // Deliver post-sign-in account & financial summary email asynchronously
      void emailService?.sendPostSignInSummary({
        user,
        authMethod: 'google',
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent') ?? null,
        requestId: req.requestId,
      });

      res.redirect(`${frontendBase}/dashboard?signin=google`);
    } catch {
      res.redirect(`${frontendBase}/?authError=google_auth_failed`);
    }
  });

  router.post('/register', authStrictLimiter, async (req, res, next) => {
    try {
      const input = registerSchema.parse(req.body);
      const passwordHash = await hashPassword(input.password);
      const sessionToken = generateOpaqueToken(32);
      const csrfToken = generateOpaqueToken(24);
      const tokenHash = hashToken(sessionToken);
      const csrfTokenHash = hashToken(csrfToken);

      const user = await db.withTransaction(async (tx) => {
        const existing = await tx.query<{ id: string }>(
          'SELECT id FROM users WHERE email = $1',
          [input.email],
        );
        if (existing.rows.length > 0) {
          throw new AppError(409, ERROR_CODES.CONFLICT, 'An account with this email already exists.');
        }

        const roleRes = await tx.query<{ id: string }>("SELECT id FROM roles WHERE name = 'user'");
        const roleId = roleRes.rows[0]?.id;
        if (!roleId) {
          throw new AppError(500, ERROR_CODES.INTERNAL_ERROR, 'Default user role is not configured.');
        }

        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO users (email, password_hash, full_name, role_id, preferred_currency, timezone)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id`,
          [
            input.email,
            passwordHash,
            input.fullName,
            roleId,
            input.preferredCurrency,
            input.timezone,
          ],
        );
        const userId = inserted.rows[0]!.id;

        await tx.query(
          `INSERT INTO sessions (user_id, token_hash, csrf_token_hash, user_agent, ip_address, expires_at)
           VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' hours')::interval)`,
          [
            userId,
            tokenHash,
            csrfTokenHash,
            req.header('user-agent')?.slice(0, 255) ?? null,
            req.ip ?? null,
            String(env.SESSION_TTL_HOURS),
          ],
        );

        const loaded = await tx.query<UserRow>(
          `SELECT u.id, u.email, u.password_hash, u.full_name, r.name AS role_name, r.permissions,
                  u.status, u.preferred_currency, u.timezone, u.date_format, u.created_at, u.updated_at
           FROM users u INNER JOIN roles r ON r.id = u.role_id
           WHERE u.id = $1`,
          [userId],
        );

        await audit.log(
          {
            actorUserId: userId,
            action: 'user.register',
            resourceType: 'user',
            resourceId: userId,
            requestId: req.requestId,
          },
          tx,
        );

        return mapUserRow(loaded.rows[0]!);
      });

      setSessionCookies(res, sessionToken, csrfToken);
      const emailSummaryQueued = emailService?.isConfigured() ?? false;
      void emailService?.sendPostSignInSummary({
        user,
        authMethod: 'register',
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent') ?? null,
        requestId: req.requestId,
      });
      res.status(201).json({ user, csrfToken, emailSummaryQueued });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', authStrictLimiter, async (req, res, next) => {
    try {
      const input = loginSchema.parse(req.body);
      const userRes = await db.query<UserRow>(
        `SELECT u.id, u.email, u.password_hash, u.full_name, r.name AS role_name, r.permissions,
                u.status, u.preferred_currency, u.timezone, u.date_format, u.created_at, u.updated_at
         FROM users u
         INNER JOIN roles r ON r.id = u.role_id
         WHERE u.email = $1`,
        [input.email],
      );

      const userRow = userRes.rows[0];
      if (!userRow || userRow.status !== 'active') {
        await audit.log({
          actorUserId: userRow?.id ?? null,
          action: 'user.login_failed',
          resourceType: 'session',
          requestId: req.requestId,
          metadata: { reason: 'invalid_credentials' },
        });
        throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid email or password.');
      }

      if (!userRow.password_hash) {
        throw new AppError(
          401,
          ERROR_CODES.UNAUTHORIZED,
          'This account uses Sign in with Google. Please click Continue with Google.',
        );
      }

      const valid = await verifyPassword(userRow.password_hash, input.password);
      if (!valid) {
        await audit.log({
          actorUserId: userRow.id,
          action: 'user.login_failed',
          resourceType: 'session',
          requestId: req.requestId,
          metadata: { reason: 'invalid_password' },
        });
        throw new AppError(401, ERROR_CODES.UNAUTHORIZED, 'Invalid email or password.');
      }

      // Transparently rehash when OWASP Argon2id parameters are upgraded
      if (needsPasswordRehash(userRow.password_hash)) {
        const updatedHash = await hashPassword(input.password);
        await db.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
          updatedHash,
          userRow.id,
        ]);
      }

      const sessionToken = generateOpaqueToken(32);
      const csrfToken = generateOpaqueToken(24);
      const tokenHash = hashToken(sessionToken);
      const csrfTokenHash = hashToken(csrfToken);

      await db.query(
        `INSERT INTO sessions (user_id, token_hash, csrf_token_hash, user_agent, ip_address, expires_at)
         VALUES ($1, $2, $3, $4, $5, NOW() + ($6 || ' hours')::interval)`,
        [
          userRow.id,
          tokenHash,
          csrfTokenHash,
          req.header('user-agent')?.slice(0, 255) ?? null,
          req.ip ?? null,
          String(env.SESSION_TTL_HOURS),
        ],
      );

      await audit.log({
        actorUserId: userRow.id,
        action: 'user.login',
        resourceType: 'session',
        requestId: req.requestId,
      });

      setSessionCookies(res, sessionToken, csrfToken);
      const user = mapUserRow(userRow);
      const emailSummaryQueued = emailService?.isConfigured() ?? false;
      void emailService?.sendPostSignInSummary({
        user,
        authMethod: 'password',
        ipAddress: req.ip ?? null,
        userAgent: req.header('user-agent') ?? null,
        requestId: req.requestId,
      });
      res.status(200).json({ user, csrfToken, emailSummaryQueued });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const auth = req.auth!;
      await db.query('UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2', [
        auth.sessionId,
        auth.user.id,
      ]);

      await audit.log({
        actorUserId: auth.user.id,
        action: 'user.logout',
        resourceType: 'session',
        resourceId: auth.sessionId,
        requestId: req.requestId,
      });

      clearSessionCookies(res);
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, async (req, res) => {
    res.status(200).json({ user: req.auth!.user });
  });

  router.patch('/preferences', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const auth = req.auth!;
      const input = updatePreferencesSchema.parse(req.body);

      const updated = await db.query<UserRow>(
        `UPDATE users
         SET full_name = COALESCE($1, full_name),
             preferred_currency = COALESCE($2, preferred_currency),
             timezone = COALESCE($3, timezone),
             date_format = COALESCE($4, date_format),
             updated_at = NOW()
         WHERE id = $5
         RETURNING id, email, password_hash, full_name,
           (SELECT name FROM roles WHERE id = users.role_id) AS role_name,
           (SELECT permissions FROM roles WHERE id = users.role_id) AS permissions,
           status, preferred_currency, timezone, date_format, created_at, updated_at`,
        [
          input.fullName ?? null,
          input.preferredCurrency ?? null,
          input.timezone ?? null,
          input.dateFormat ?? null,
          auth.user.id,
        ],
      );

      await cache.delByPrefix(`dash:${auth.user.id}:`);
      await audit.log({
        actorUserId: auth.user.id,
        action: 'user.preferences_updated',
        resourceType: 'user',
        resourceId: auth.user.id,
        requestId: req.requestId,
        metadata: { updatedFields: Object.keys(input) },
      });

      res.status(200).json({ user: mapUserRow(updated.rows[0]!) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/change-password', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const auth = req.auth!;
      const input = changePasswordSchema.parse(req.body);

      const userRes = await db.query<{ password_hash: string | null }>(
        'SELECT password_hash FROM users WHERE id = $1',
        [auth.user.id],
      );
      const currentHash = userRes.rows[0]?.password_hash;
      if (!currentHash) {
        throw new AppError(
          400,
          ERROR_CODES.VALIDATION_ERROR,
          'This account uses Sign in with Google and does not have a local password.',
        );
      }
      if (!(await verifyPassword(currentHash, input.currentPassword))) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'Current password is incorrect.', [
          { field: 'currentPassword', issue: 'Current password is incorrect.' },
        ]);
      }

      const newHash = await hashPassword(input.newPassword);
      await db.withTransaction(async (tx) => {
        await tx.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
          newHash,
          auth.user.id,
        ]);
        // Revoke all other active sessions on password change
        await tx.query(
          'UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL',
          [auth.user.id, auth.sessionId],
        );
        await audit.log(
          {
            actorUserId: auth.user.id,
            action: 'user.password_changed',
            resourceType: 'user',
            resourceId: auth.user.id,
            requestId: req.requestId,
          },
          tx,
        );
      });

      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/sessions', requireAuth, async (req, res, next) => {
    try {
      const auth = req.auth!;
      const rows = await db.query<{
        id: string;
        user_agent: string | null;
        ip_address: string | null;
        created_at: Date;
        expires_at: Date;
      }>(
        `SELECT id, user_agent, ip_address, created_at, expires_at
         FROM sessions
         WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
         ORDER BY created_at DESC`,
        [auth.user.id],
      );

      res.status(200).json({
        items: rows.rows.map((r) => ({
          id: r.id,
          userAgent: r.user_agent,
          ipAddress: r.ip_address,
          createdAt: new Date(r.created_at).toISOString(),
          expiresAt: new Date(r.expires_at).toISOString(),
          isCurrent: r.id === auth.sessionId,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/sessions/:id', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const auth = req.auth!;
      const sessionId = uuidSchema.parse(req.params.id);
      const updated = await db.query<{ id: string }>(
        `UPDATE sessions SET revoked_at = NOW()
         WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL
         RETURNING id`,
        [sessionId, auth.user.id],
      );

      if (updated.rows.length === 0) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND, 'Session not found.');
      }

      await audit.log({
        actorUserId: auth.user.id,
        action: 'user.session_revoked',
        resourceType: 'session',
        resourceId: sessionId,
        requestId: req.requestId,
      });

      if (sessionId === auth.sessionId) {
        clearSessionCookies(res);
      }

      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/account', requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const auth = req.auth!;
      if (!auth.user.permissions.includes(PERMISSIONS.TRANSACTIONS_WRITE_OWN)) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN, 'Account deletion not permitted.');
      }

      await db.withTransaction(async (tx) => {
        await audit.log(
          {
            actorUserId: auth.user.id,
            action: 'user.account_deleted',
            resourceType: 'user',
            resourceId: auth.user.id,
            requestId: req.requestId,
          },
          tx,
        );
        await tx.query('DELETE FROM users WHERE id = $1', [auth.user.id]);
      });

      await cache.delByPrefix(`dash:${auth.user.id}:`);
      await cache.delByPrefix(`cat:${auth.user.id}`);
      clearSessionCookies(res);
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
