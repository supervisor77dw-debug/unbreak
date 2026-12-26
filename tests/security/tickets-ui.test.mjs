// The real operating sequence in the built app: real session cookie, real APIs, real Prisma on an
// in-memory Postgres (PGlite). Fake data only.
// Usage: next build, then next start -p 3917 with NEXTAUTH_SECRET=test-only and
// DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5458/postgres?sslmode=disable and
// NODE_OPTIONS="--require ./tests/security/fixtures/one-db-connection.cjs", then
//   node --test tests/security/tickets-ui.test.mjs        (SHOTS=<dir> saves screenshots)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { chromium } from '@playwright/test';
import { encode } from 'next-auth/jwt';

const BASE = process.env.BASE_URL || 'http://localhost:3917';
let db, server, browser, page;
const errors = [];
const shot = name => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });

before(async () => {
  db = await PGlite.create();
  await db.exec(readFileSync('tests/security/fixtures/admin-schema.sql', 'utf8'));
  await db.exec(`INSERT INTO admin_users (id, email, name, role, "updatedAt") VALUES ('u1', 'staff@example.org', 'Test Staff', 'STAFF', now())`);
  server = new PGLiteSocketServer({ db, port: 5458, host: '127.0.0.1' });
  await server.start();
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const value = await encode({ token: { id: 'u1', name: 'Test Staff', email: 'staff@example.org', role: 'STAFF' }, secret: 'test-only' });
  await context.addCookies([{ name: 'next-auth.session-token', value, url: BASE }]);
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  // the other overview numbers come from Supabase, which does not exist here
  await page.route('**/api/admin/stats', route => route.fulfill({ json: { openTickets: 2 } }));
});
after(async () => { await browser?.close(); await server?.stop(); await db?.close(); });

test('overview, menu, new request, detail, note, status, filter', async () => {
  await page.goto(`${BASE}/admin`);
  await page.getByText('Offene Anfragen', { exact: true }).waitFor();
  await page.locator('a[href="/admin/tickets"]').click();
  await page.getByText('Keine Anfragen gefunden').waitFor();

  await page.getByRole('button', { name: 'Neue Anfrage' }).click();
  await page.getByLabel('E-Mail des Kunden').fill('kunde@example.org');
  await page.getByLabel('Name (optional)').fill('Erika Beispiel');
  await page.getByLabel('Betreff').fill('Halter wackelt');
  await page.getByLabel('Anliegen').fill('Am Telefon gemeldet.');
  await page.getByLabel('Art', { exact: true }).selectOption('COMPLAINT');
  await shot('1-neue-anfrage');
  await page.getByRole('button', { name: 'Speichern' }).click();

  await page.getByRole('heading', { name: 'Halter wackelt' }).waitFor();
  await page.getByText('Am Telefon gemeldet.').waitFor();
  await page.getByLabel('Neue Notiz').fill('Rückruf erledigt.');
  await page.getByRole('button', { name: 'Notiz speichern' }).click();
  await page.getByText('Notizen (1)').waitFor();
  await page.getByLabel('Status').selectOption('IN_PROGRESS');
  await page.getByText('Gespeichert').waitFor();
  await shot('2-detail');
  await page.reload();
  await page.getByText('Rückruf erledigt.').waitFor();
  assert.equal(await page.getByLabel('Status').inputValue(), 'IN_PROGRESS');

  await page.goto(`${BASE}/admin/tickets`);
  await page.getByRole('link', { name: 'Halter wackelt' }).waitFor();
  await shot('3-liste');
  await page.getByLabel('Status filtern').selectOption('CLOSED');
  await page.getByText('Keine Anfragen gefunden').waitFor();
  await page.goto(`${BASE}/admin/tickets?status=OPEN`);
  await page.getByText('Keine Anfragen gefunden').waitFor();
  assert.equal(await page.getByLabel('Status filtern').inputValue(), 'OPEN');
  assert.deepEqual(errors, []);
});

test('a failing database shows a message instead of crashing', async () => {
  await page.route('**/api/admin/tickets?*', route => route.fulfill({ status: 500, json: { error: 'Internal server error' } }));
  await page.goto(`${BASE}/admin/tickets`);
  await page.getByText('Anfragen konnten nicht geladen werden').waitFor();
  assert.deepEqual(errors, []);
});
