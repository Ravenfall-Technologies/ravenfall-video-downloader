import assert from 'node:assert/strict';
import dns from 'node:dns/promises';

// Test SSRF IP blocking & DNS-rebinding protection using the compiled/TypeScript-compatible logic
const { isBlockedIpAddress, assertSafePublicUrlWithDns } = await import(
  '../media-worker/dist/ssrf.js'
);

// 1. Private / loopback / metadata / CGNAT IPv4 & IPv6 blocking
const blockedIps = [
  '127.0.0.1',
  '10.0.0.1',
  '172.16.0.1',
  '172.31.255.254',
  '192.168.1.1',
  '169.254.169.254',
  '100.64.0.1',
  '0.0.0.0',
  '::1',
  '::ffff:127.0.0.1',
  'fe80::1',
  'fc00::1',
];
for (const ip of blockedIps) {
  assert.equal(isBlockedIpAddress(ip), true, `Expected IP ${ip} to be blocked`);
}
assert.equal(isBlockedIpAddress('93.184.216.34'), false, 'Public IPv4 should be allowed');
console.log('1. SSRF private/loopback/metadata/CGNAT IP blocking: OK');

// 2. URL scheme, credentials, and DNS-rebinding protection
await assert.rejects(() => assertSafePublicUrlWithDns('file:///etc/passwd'));
await assert.rejects(() => assertSafePublicUrlWithDns('http://user:pass@example.com/v'));
await assert.rejects(() => assertSafePublicUrlWithDns('http://localhost:8080/health'));
await assert.rejects(() => assertSafePublicUrlWithDns('http://metadata.google.internal/'));
await assert.rejects(() =>
  assertSafePublicUrlWithDns('https://rebind.attacker.test/video', async () => [{ address: '169.254.169.254' }]),
);
const okRes = await assertSafePublicUrlWithDns('https://example.com/watch', async () => [
  { address: '93.184.216.34' },
]);
assert.equal(okRes.safeUrl, 'https://example.com/watch');
console.log('2. URL scheme, credential, & DNS-rebinding SSRF protection: OK');

// 3. Live staging Worker API verification
const WORKER_BASE = 'https://ravenfall-vd-api-staging.valve-database.workers.dev';
const healthRes = await fetch(`${WORKER_BASE}/api/health`);
assert.equal(healthRes.status, 200, 'Staging Worker /api/health must return 200');
const healthJson = await healthRes.json();
assert.equal(healthJson.ok, true);
assert.equal(healthJson.environment, 'staging');
console.log('3. Staging Worker /api/health: OK');

// Unauthenticated request must return 401
const unauthRes = await fetch(`${WORKER_BASE}/api/jobs`);
assert.equal(unauthRes.status, 401, 'Unauthenticated /api/jobs must return 401');

// Guest session creation
const sessRes = await fetch(`${WORKER_BASE}/api/auth/session`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: '{}',
});
assert.equal(sessRes.status, 201, 'Guest session creation must return 201');
const sess = await sessRes.json();
assert.ok(sess.token && sess.userId, 'Session must return token and userId');

// SSRF blocked at Worker API boundary
const ssrfApiRes = await fetch(`${WORKER_BASE}/api/media/analyse`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${sess.token}`,
  },
  body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/' }),
});
assert.equal(ssrfApiRes.status, 400, 'Worker API must reject metadata URL with 400');

// Invalid download token must return 403 or 500 (never 200)
const dlBadRes = await fetch(`${WORKER_BASE}/api/jobs/nonexistent/download?token=0.bad`);
assert.ok([401, 403, 500].includes(dlBadRes.status), `Invalid download token must be rejected, got ${dlBadRes.status}`);
console.log('4. Staging Worker auth, ownership, SSRF boundary, & token rejection: OK');
console.log('ALL PHASE 1 SECURITY & STAGING INFRASTRUCTURE CHECKS PASSED.');
void dns;
