import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  calculateSavingsChallengeStats,
  createBudgetSchema,
  createTransactionSchema,
  decodeTransactionCursor,
  emailSchema,
  encodeTransactionCursor,
  formatDisplayDate,
  fromMinorUnits,
  getDayTargetAmount,
  registerSchema,
  toMinorUnits,
} from './index.js';

test('money arithmetic avoids floating-point drift', () => {
  const a = toMinorUnits('0.10', 'USD');
  const b = toMinorUnits('0.20', 'USD');
  assert.equal(a + b, 30);
  assert.equal(fromMinorUnits(a + b, 'USD'), '0.30');

  const jpy = toMinorUnits('1500', 'JPY');
  assert.equal(jpy, 1500);
  assert.equal(fromMinorUnits(jpy, 'JPY'), '1500');
});

test('transaction schema rejects zero or negative amounts', () => {
  const res = createTransactionSchema.safeParse({
    categoryId: '11111111-1111-4111-8111-111111111111',
    type: 'expense',
    amount: '0',
    transactionDate: '2026-12-26',
  });
  assert.equal(res.success, false);
});

test('transaction schema normalizes positive amounts', () => {
  const res = createTransactionSchema.safeParse({
    categoryId: '11111111-1111-4111-8111-111111111111',
    type: 'expense',
    amount: 42.5,
    transactionDate: '2026-12-26',
    description: 'Lunch',
  });
  assert.equal(res.success, true);
  if (res.success) {
    assert.equal(res.data.amount, '42.50');
  }
});

test('budget schema validates periodEnd >= periodStart', () => {
  const bad = createBudgetSchema.safeParse({
    categoryId: null,
    amountLimit: '500.00',
    periodStart: '2026-12-31',
    periodEnd: '2026-12-01',
  });
  assert.equal(bad.success, false);
});

test('register schema enforces password complexity', () => {
  const weak = registerSchema.safeParse({
    email: 'user@example.com',
    password: 'password123',
    fullName: 'Test User',
  });
  assert.equal(weak.success, false);
});

test('email schema requires valid email with @ and rejects numeric-only inputs', () => {
  assert.equal(emailSchema.safeParse('1234567890').success, false);
  assert.equal(emailSchema.safeParse('12345@example.com').success, false);
  assert.equal(emailSchema.safeParse('notanemail').success, false);
  assert.equal(emailSchema.safeParse('ruturaj.d@example.com').success, true);
});

test('cursor encode/decode roundtrips valid cursor and rejects tampered values', () => {
  const encoded = encodeTransactionCursor({
    transactionDate: '2026-12-26',
    id: '11111111-1111-4111-8111-111111111111',
  });
  const decoded = decodeTransactionCursor(encoded);
  assert.deepEqual(decoded, {
    transactionDate: '2026-12-26',
    id: '11111111-1111-4111-8111-111111111111',
  });
  assert.equal(decodeTransactionCursor('not-valid-base64'), null);
});

test('formatDisplayDate respects user date preference', () => {
  assert.equal(formatDisplayDate('2026-12-26', 'YYYY-MM-DD'), '2026-12-26');
  assert.equal(formatDisplayDate('2026-12-26', 'MM/DD/YYYY'), '12/26/2026');
  assert.equal(formatDisplayDate('2026-12-26', 'DD/MM/YYYY'), '26/12/2026');
});

test('RBAC permissions restrict admin capabilities from standard users', () => {
  assert.equal(ROLE_PERMISSIONS.user.includes(PERMISSIONS.ADMIN_DLQ_MANAGE), false);
  assert.equal(ROLE_PERMISSIONS.admin.includes(PERMISSIONS.ADMIN_DLQ_MANAGE), true);
});

test('1-year daily savings challenge computes +1 rupee daily progressive and fixed totals', () => {
  assert.equal(getDayTargetAmount(1, 'progressive', 1, 1), 1);
  assert.equal(getDayTargetAmount(365, 'progressive', 1, 1), 365);

  const prog = calculateSavingsChallengeStats({
    mode: 'progressive',
    baseAmount: 1,
    dailyIncrement: 1,
    cutDays: [1, 2, 3],
  });
  assert.equal(prog.totalTarget, 66795);
  assert.equal(prog.totalSaved, 6);
  assert.equal(prog.daysCompleted, 3);

  const fixed = calculateSavingsChallengeStats({
    mode: 'fixed',
    baseAmount: 1,
    dailyIncrement: 0,
    cutDays: [1, 10],
  });
  assert.equal(fixed.totalTarget, 365);
  assert.equal(fixed.totalSaved, 2);
});
