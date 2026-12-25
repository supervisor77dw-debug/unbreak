// Drives public/reset-password.html in a headless browser. Supabase is faked at network
// level, nothing leaves the machine. Usage: node --test tests/security/reset-password.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from '@playwright/test';

const SITE = 'https://www.unbreak-one.com';
const SUPABASE = 'https://example.supabase.co';
const read = path => readFileSync(new URL(`../../${path}`, import.meta.url));
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const user = { id: 'u1', email: 'admin@example.org', aud: 'authenticated', role: 'authenticated' };
const jwt = ['{"alg":"HS256","typ":"JWT"}', JSON.stringify({ sub: 'u1', exp: 4102444800 }), 'sig']
  .map(part => Buffer.from(part).toString('base64url')).join('.');
const RECOVERY = `#access_token=${jwt}&refresh_token=r&expires_in=3600&token_type=bearer&type=recovery`;

let browser;
before(async () => { browser = await chromium.launch({ channel: 'chrome', headless: true }); });
after(() => browser?.close());

async function open(hash = '', { updateStatus = 200 } = {}) {
  const page = await browser.newPage();
  const calls = [];
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === SITE && url.pathname === '/reset-password.html') {
      return route.fulfill({ contentType: 'text/html', body: read('public/reset-password.html') });
    }
    if (url.origin === SITE && url.pathname === '/api/config') {
      return route.fulfill({ contentType: 'application/javascript',
        body: `window.SUPABASE_CONFIG = { url: "${SUPABASE}", anonKey: "anon" };` });
    }
    if (url.hostname === 'cdn.jsdelivr.net') {
      return route.fulfill({ contentType: 'application/javascript', headers: CORS,
        body: read('node_modules/@supabase/supabase-js/dist/umd/supabase.js') });
    }
    if (url.origin !== SUPABASE) return route.abort();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    calls.push({ method: request.method(), path: url.pathname, query: url.searchParams, body: request.postDataJSON() });
    if (url.pathname === '/auth/v1/user' && request.method() === 'PUT' && updateStatus !== 200) {
      return route.fulfill({ status: updateStatus, headers: CORS, json: { msg: 'Password is too weak' } });
    }
    return route.fulfill({ status: 200, headers: CORS, json: url.pathname === '/auth/v1/user' ? user : {} });
  });
  await page.goto(`${SITE}/reset-password.html${hash}`);
  return { page, calls, updates: () => calls.filter(c => c.method === 'PUT') };
}

const shows = (page, text) => page.getByText(text).waitFor({ timeout: 5000 });

async function setPassword(page, first, second = first) {
  await page.fill('#password', first);
  await page.fill('#repeat', second);
  await page.click('#save');
}

test('without a recovery link it sends a reset mail that leads back to this page', async () => {
  const { page, calls } = await open();
  await page.fill('#email', 'admin@example.org');
  await page.click('#send');
  await shows(page, 'Falls zu dieser Adresse ein Konto besteht');
  const [call] = calls.filter(c => c.path === '/auth/v1/recover');
  assert.equal(call.body.email, 'admin@example.org');
  assert.equal(call.query.get('redirect_to'), `${SITE}/reset-password.html`);
  assert.equal(await page.locator('#password').isVisible(), false);
});

test('a recovery link sets the new password and removes the token from the address', async () => {
  const { page, updates } = await open(RECOVERY);
  await page.locator('#password').waitFor({ timeout: 5000 });
  assert.equal(page.url().includes('access_token'), false);
  await setPassword(page, 'ein-neues-passwort');
  await shows(page, 'Passwort geändert');
  assert.equal(updates()[0].body.password, 'ein-neues-passwort');
});

test('short or differing passwords are not sent', async () => {
  const { page, updates } = await open(RECOVERY);
  await page.locator('#password').waitFor({ timeout: 5000 });
  await setPassword(page, 'kurz');
  await shows(page, 'mindestens 10 Zeichen');
  await setPassword(page, 'ein-neues-passwort', 'etwas-anderes-hier');
  await shows(page, 'stimmen nicht überein');
  assert.equal(updates().length, 0);
});

test('a refusal from Supabase is shown', async () => {
  const { page } = await open(RECOVERY, { updateStatus: 422 });
  await page.locator('#password').waitFor({ timeout: 5000 });
  await setPassword(page, 'ein-neues-passwort');
  await shows(page, 'Password is too weak');
});

test('an expired link says so and offers a new one', async () => {
  const { page } = await open('#error=access_denied&error_code=otp_expired&error_description=expired');
  await shows(page, 'abgelaufen');
  assert.equal(await page.locator('#email').isVisible(), true);
});

test('the script from the CDN is pinned by its hash', async () => {
  const hash = createHash('sha384').update(read('node_modules/@supabase/supabase-js/dist/umd/supabase.js')).digest('base64');
  const html = read('public/reset-password.html').toString();
  assert.ok(html.includes('@supabase/supabase-js@2.89.0/dist/umd/supabase.js'));
  assert.ok(html.includes(`sha384-${hash}`));
});
