// The ticket system has no way to create tickets yet, so the back office must not link to it.
// Usage: next start, then BASE_URL=http://localhost:3917 node --test tests/security/admin-tickets-menu.test.mjs
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from '@playwright/test';

const BASE = process.env.BASE_URL || 'http://localhost:3917';
let browser;
before(async () => { browser = await chromium.launch({ channel: 'chrome', headless: true }); });
after(() => browser?.close());

for (const role of ['ADMIN', 'STAFF', 'SUPPORT']) {
  test(`${role}: overview has no ticket links, other entries stay`, async () => {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/auth/session', route => route.fulfill({ json: {
      user: { id: 'u1', email: 'u1@example.org', name: 'Test', role }, expires: '2099-01-01T00:00:00Z' } }));
    await page.route('**/api/admin/stats', route => route.fulfill({ json: { ordersToday: 1, openTickets: 0 } }));
    await page.goto(`${BASE}/admin`);
    await page.getByText('Bestellungen Heute').waitFor();
    assert.equal(await page.locator('a[href^="/admin/tickets"]').count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), /Tickets|Anfragen/);
    for (const href of ['/admin/orders', '/admin/customers']) {
      assert.ok(await page.locator(`a[href="${href}"]`).count() > 0, href);
    }
    assert.deepEqual(errors, []);
    await page.close();
  });
}
