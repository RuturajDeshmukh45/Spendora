import nodemailer from 'nodemailer';
import {
  calculateSavingsChallengeStats,
  formatMoney,
  type CurrencyCode,
  type SavingsMode,
  type UserProfile,
} from '@spendora/shared';
import { env } from '../config/env.js';
import type { DatabaseClient } from '../lib/db.js';
import { logger } from '../lib/logger.js';
import type { AuditService } from './auditService.js';

export interface PostSignInEmailInput {
  user: UserProfile;
  authMethod: 'google' | 'password' | 'register';
  ipAddress?: string | null;
  userAgent?: string | null;
  requestId?: string;
}

export interface EmailDeliveryService {
  isConfigured(): boolean;
  sendPostSignInSummary(input: PostSignInEmailInput): Promise<'sent' | 'skipped'>;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createEmailService(deps: {
  db: DatabaseClient;
  audit: AuditService;
}): EmailDeliveryService {
  const { db, audit } = deps;

  function isConfigured(): boolean {
    return Boolean(env.SMTP_HOST.trim());
  }

  async function buildAccountSummary(user: UserProfile) {
    const [txTotalsRes, budgetsRes, savingsRes] = await Promise.all([
      db.query<{
        income_total: string;
        expense_total: string;
        tx_count: string;
      }>(
        `SELECT
           COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0)::text AS income_total,
           COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0)::text AS expense_total,
           COUNT(*)::text AS tx_count
         FROM transactions
         WHERE user_id = $1`,
        [user.id],
      ),
      db.query<{
        category_name: string | null;
        amount_limit: string;
        spent_amount: string;
        currency: CurrencyCode;
      }>(
        `SELECT
           c.name AS category_name,
           b.amount_limit::text AS amount_limit,
           COALESCE(SUM(t.amount), 0)::text AS spent_amount,
           b.currency
         FROM budgets b
         LEFT JOIN categories c ON c.id = b.category_id
         LEFT JOIN transactions t
           ON t.user_id = b.user_id
          AND t.type = 'expense'
          AND t.transaction_date BETWEEN b.period_start AND b.period_end
          AND (b.category_id IS NULL OR t.category_id = b.category_id)
         WHERE b.user_id = $1
         GROUP BY b.id, c.name, b.amount_limit, b.currency
         ORDER BY b.period_end DESC
         LIMIT 5`,
        [user.id],
      ),
      db.query<{
        mode: SavingsMode;
        base_amount: string;
        daily_increment: string;
        currency: CurrencyCode;
        cut_days: number[];
      }>(
        `SELECT mode, base_amount::text, daily_increment::text, currency, cut_days
         FROM savings_challenges
         WHERE user_id = $1`,
        [user.id],
      ),
    ]);

    const income = Number(txTotalsRes.rows[0]?.income_total ?? '0').toFixed(2);
    const expense = Number(txTotalsRes.rows[0]?.expense_total ?? '0').toFixed(2);
    const net = (Number(income) - Number(expense)).toFixed(2);
    const txCount = Number.parseInt(txTotalsRes.rows[0]?.tx_count ?? '0', 10);

    const savRow = savingsRes.rows[0];
    const savStats = savRow
      ? calculateSavingsChallengeStats({
          mode: savRow.mode,
          baseAmount: Number(savRow.base_amount),
          dailyIncrement: Number(savRow.daily_increment),
          cutDays: Array.isArray(savRow.cut_days) ? savRow.cut_days : [],
        })
      : null;

    return {
      income,
      expense,
      net,
      txCount,
      budgets: budgetsRes.rows,
      savings: savRow && savStats ? { ...savStats, currency: savRow.currency } : null,
    };
  }

  async function sendPostSignInSummary(input: PostSignInEmailInput): Promise<'sent' | 'skipped'> {
    const { user, authMethod, ipAddress, userAgent, requestId } = input;
    const summary = await buildAccountSummary(user);
    const signInTime = new Date().toISOString();
    const methodLabel =
      authMethod === 'google'
        ? 'Sign in with Google'
        : authMethod === 'register'
          ? 'New Account Registration'
          : 'Email & Password';

    const textLines = [
      `Hello ${user.fullName},`,
      '',
      `You signed in to Spendora (${methodLabel}).`,
      '',
      '--- Account & Session Info ---',
      `Name: ${user.fullName}`,
      `Email: ${user.email}`,
      `Role: ${user.role}`,
      `Preferred Currency: ${user.preferredCurrency}`,
      `Timezone: ${user.timezone}`,
      `Date Format: ${user.dateFormat}`,
      `Time (UTC): ${signInTime}`,
      `IP Address: ${ipAddress ?? 'Unknown'}`,
      `Device: ${userAgent ? userAgent.slice(0, 120) : 'Browser'}`,
      '',
      '--- Spendora Financial Summary ---',
      `Total Transactions: ${summary.txCount}`,
      `Total Income: ${formatMoney(summary.income, user.preferredCurrency)}`,
      `Total Expenses: ${formatMoney(summary.expense, user.preferredCurrency)}`,
      `Net Balance: ${formatMoney(summary.net, user.preferredCurrency)}`,
      `Active Budgets Shown: ${summary.budgets.length}`,
      ...summary.budgets.map(
        (b) =>
          `  - ${b.category_name ?? 'Overall Budget'}: ${formatMoney(b.spent_amount, b.currency)} / ${formatMoney(b.amount_limit, b.currency)}`,
      ),
      ...(summary.savings
        ? [
            `1-Year Save Chart: ${summary.savings.daysCompleted}/365 days cut (${formatMoney(summary.savings.totalSaved, summary.savings.currency)} saved of ${formatMoney(summary.savings.totalTarget, summary.savings.currency)})`,
          ]
        : []),
      '',
      'If this sign-in was not you, open Spendora Settings -> Security & Sessions to revoke access immediately.',
    ];

    const html = `
      <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;background:#f5f7fb;padding:24px;color:#0f172a;">
        <div style="background:#ffffff;border:1px solid #e8edf5;border-radius:16px;padding:24px;">
          <h2 style="margin:0 0 8px;color:#0b74ff;">Spendora Sign-In Summary</h2>
          <p style="margin:0 0 16px;color:#475569;">Hello <strong>${escapeHtml(user.fullName)}</strong>, your Spendora account summary is below.</p>
          <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
            <tr><td style="padding:6px 0;color:#64748b;">Sign-In Method</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(methodLabel)}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Email</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(user.email)}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Currency / Timezone</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(user.preferredCurrency)} · ${escapeHtml(user.timezone)}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Sign-In Time (UTC)</td><td style="padding:6px 0;">${escapeHtml(signInTime)}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">IP / Device</td><td style="padding:6px 0;">${escapeHtml(ipAddress ?? 'Unknown')} · ${escapeHtml(userAgent ? userAgent.slice(0, 80) : 'Browser')}</td></tr>
          </table>
          <div style="background:#eff6ff;border-radius:12px;padding:16px;margin-bottom:16px;">
            <h3 style="margin:0 0 8px;font-size:15px;color:#0f172a;">Financial Snapshot</h3>
            <p style="margin:4px 0;"><strong>Income:</strong> ${escapeHtml(formatMoney(summary.income, user.preferredCurrency))}</p>
            <p style="margin:4px 0;"><strong>Expenses:</strong> ${escapeHtml(formatMoney(summary.expense, user.preferredCurrency))}</p>
            <p style="margin:4px 0;"><strong>Net Balance:</strong> ${escapeHtml(formatMoney(summary.net, user.preferredCurrency))}</p>
            <p style="margin:4px 0;"><strong>Transactions:</strong> ${summary.txCount}</p>
            ${
              summary.savings
                ? `<p style="margin:4px 0;"><strong>1-Year Save Chart:</strong> ${summary.savings.daysCompleted}/365 days cut (${escapeHtml(formatMoney(summary.savings.totalSaved, summary.savings.currency))})</p>`
                : ''
            }
          </div>
          <p style="margin:0;font-size:12px;color:#64748b;">
            If this was not you, sign in to Spendora and revoke active sessions under Settings.
          </p>
        </div>
      </div>
    `;

    if (!isConfigured()) {
      logger.info(
        { requestId, actorUserId: user.id, authMethod },
        'SMTP not configured; post-sign-in summary email skipped',
      );
      await audit.log({
        actorUserId: user.id,
        action: 'user.signin_email_skipped',
        resourceType: 'email',
        requestId,
        metadata: { reason: 'smtp_not_configured', authMethod },
      });
      return 'skipped';
    }

    try {
      const transporter = nodemailer.createTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        ...(env.SMTP_USER
          ? {
              auth: {
                user: env.SMTP_USER,
                pass: env.SMTP_PASS,
              },
            }
          : {}),
        connectionTimeout: 6000,
        greetingTimeout: 6000,
      });

      await transporter.sendMail({
        from: env.SMTP_FROM,
        to: user.email,
        subject: `Spendora Sign-In & Account Summary (${user.preferredCurrency})`,
        text: textLines.join('\n'),
        html,
      });

      await audit.log({
        actorUserId: user.id,
        action: 'user.signin_email_sent',
        resourceType: 'email',
        requestId,
        metadata: { authMethod },
      });
      return 'sent';
    } catch (err) {
      logger.warn(
        {
          requestId,
          actorUserId: user.id,
          err: err instanceof Error ? err.message : 'SMTP send error',
        },
        'Failed to deliver post-sign-in summary email',
      );
      return 'skipped';
    }
  }

  return {
    isConfigured,
    sendPostSignInSummary,
  };
}
