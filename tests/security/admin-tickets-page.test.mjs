// Drives the built /admin/tickets page in a headless browser with faked session and API.
// Usage: next start, then BASE_URL=http://localhost:3917 node --test tests/security/admin-tickets-page.test.mjs
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from '@playwright/test';

const BASE = process.env.BASE_URL || 'http://localhost:3917';
const session = { user: { id: 'u1', email: 'admin@example.org', name: 'Test', role: 'ADMIN' }, expires: '2099-01-01T00:00:00Z' };

let browser;
before(async () => { browser = await chromium.launch({ channel: 'chrome', headless: true }); });
after(() => browser?.close());

async function open(status, body) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/auth/session', route => route.fulfill({ json: session }));
  await page.route('**/api/admin/tickets?*', route => route.fulfill({ status, json: body }));
  const answered = page.waitForResponse(r => r.url().includes('/api/admin/tickets?'));
  await page.goto(`${BASE}/admin/tickets`);
  await answered;
  await page.waitForTimeout(800);
  const text = await page.locator('body').innerText();
  await page.close();
  return { errors, text };
}

for (const [status, error] of [[500, 'Failed to fetch tickets'], [401, 'Unauthorized - Please login']]) {
  test(`an API answer ${status} shows a message instead of crashing`, async () => {
    const { errors, text } = await open(status, { error });
    assert.deepEqual(errors, []);
    assert.match(text, /Tickets konnten nicht geladen werden/);
    assert.doesNotMatch(text, /No tickets found/);
  });
}

test('a successful answer still lists the tickets', async () => {
  const { errors, text } = await open(200, {
    tickets: [{ id: 't1', ticket_number: 'T-TEST-1', subject: 'Beispiel', status: 'open', priority: 'low',
      customer_email: 'kunde@example.org', created_at: '2026-01-01T00:00:00Z' }],
    pagination: { page: 1, limit: 50, total: 1, totalPages: 1 },
  });
  assert.deepEqual(errors, []);
  assert.match(text, /T-TEST-1/);
  assert.doesNotMatch(text, /konnten nicht geladen/);
});
