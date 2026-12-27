import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SpendoraApiError,
  createIdempotencyKey,
  getExportDownloadUrl,
  getGoogleAuthUrl,
} from './api.js';

test('createIdempotencyKey returns unique non-empty keys', () => {
  const k1 = createIdempotencyKey();
  const k2 = createIdempotencyKey();
  assert.ok(k1.length >= 8);
  assert.notEqual(k1, k2);
});

test('getExportDownloadUrl targets versioned export endpoint', () => {
  const url = getExportDownloadUrl('11111111-1111-4111-8111-111111111111');
  assert.match(url, /\/api\/v1\/reports\/export\/11111111-1111-4111-8111-111111111111\?download=true$/);
});

test('getGoogleAuthUrl targets Google OAuth start endpoint', () => {
  assert.match(getGoogleAuthUrl(), /\/api\/v1\/auth\/google$/);
});

test('SpendoraApiError stores status, code, and requestId', () => {
  const err = new SpendoraApiError(429, 'RATE_LIMITED', 'Slow down', 'req_abc123');
  assert.equal(err.status, 429);
  assert.equal(err.code, 'RATE_LIMITED');
  assert.equal(err.requestId, 'req_abc123');
});
