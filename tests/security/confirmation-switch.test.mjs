// Synthetic cases for the order confirmation switch.
// Real handlers and real supabase client; database, Stripe, Resend and sign-in are in-process fakes.
// Run only in an isolated environment without network and secrets:
//   node tests/security/confirmation-switch.test.mjs
// (without --test: the handlers' log output breaks the test runner's channel)
// Needs the repository's node_modules and the package "esbuild" (nothing is downloaded here).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { after, before, beforeEach, test } from 'node:test';
import { storage } from './fixtures/shop-rest.mjs';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '../..');
const out = join(root, 'node_modules/.cache/confirmation-switch');
const tmp = join(root, 'tests/security/.tmp'); // three folders deep, like pages/api/webhooks
const LIVE_BASE = 'eda2d71';
const SHOP = 'bestellungen@example.invalid';
const CUSTOMER = 'kunde@example.invalid';

// ---------- fake database ----------
let tables, broken, buckets;
const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
async function database(input, init = {}) {
  const url = new URL(String(input.url || input));
  assert.equal(url.hostname, 'db.invalid', 'no other network access');
  const method = init.method || 'GET';
  const headers = new Headers(init.headers);
  if (url.pathname.startsWith('/storage/v1/')) {
    if (broken?.(method, 'storage', url.pathname)) return reply(500, { statusCode: '500', message: 'synthetic failure' });
    return new Promise(done => storage(buckets, url.pathname.replace('/storage/v1/', ''), init.body || '', (status, body) => done(reply(status, body))));
  }
  const name = url.pathname.replace('/rest/v1/', '');
  if (name.startsWith('rpc/')) return reply(200, 'UO-2026-000001');
  const body = init.body ? JSON.parse(init.body) : null;
  const fault = broken?.(method, name, body);
  if (fault) return reply(500, { code: 'XX000', message: 'synthetic failure' });
  const table = (tables[name] ||= []);
  const filters = [...url.searchParams].filter(([k]) => !['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or'].includes(k));
  const matches = row => filters.every(([k, f]) => {
    if (f === 'is.null') return row[k] == null;
    if (f.startsWith('eq.')) return String(row[k]) === f.slice(3);
    if (f.startsWith('neq.')) return String(row[k]) !== f.slice(4);
    throw new Error('filter not faked: ' + f);
  });
  let rows;
  if (method === 'GET' || method === 'HEAD') rows = table.filter(matches);
  else if (method === 'PATCH') rows = table.filter(matches).map(row => Object.assign(row, body));
  else if (method === 'POST') rows = [body].flat().map(item => {
    const key = url.searchParams.get('on_conflict');
    const old = key && table.find(row => row[key] === item[key]);
    if (old) return Object.assign(old, item);
    table.push({ ...item });
    return item;
  });
  else throw new Error('method not faked: ' + method);
  if (headers.get('accept')?.includes('pgrst.object')) {
    return rows.length === 1 ? reply(200, rows[0]) : reply(406, { code: 'PGRST116', details: 'Results contain 0 rows', message: 'no single row' });
  }
  return reply(200, rows);
}

// ---------- handlers ----------
let webhook, baseWebhook, settingsApi, manualMailApi, realFetch;
before(() => {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: 'http://db.invalid', SUPABASE_URL: 'http://db.invalid', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'fake', SUPABASE_SERVICE_ROLE_KEY: 'fake',
    DATABASE_URL: 'postgres://127.0.0.1/none', STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_SECRET_KEY_TEST: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: 'whsec_fake',
    RESEND_API_KEY: 're_fake', ADMIN_ORDER_EMAIL: SHOP, EMAIL_FROM_ORDERS: 'shop@example.invalid',
  });
  rmSync(out, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  // the live handler, for the way back
  writeFileSync(join(tmp, 'live-webhook.js'), execFileSync('git', ['show', `${LIVE_BASE}:pages/api/webhooks/stripe.js`], { cwd: root }));
  const fake = join(root, 'tests/security/fakes/switch-providers.cjs');
  const auth = join(root, 'tests/security/fakes/switch-next-auth.cjs');
  require('esbuild').buildSync({
    absWorkingDir: root, bundle: true, platform: 'node', format: 'cjs', outdir: out, outExtension: { '.js': '.cjs' }, logLevel: 'warning',
    entryPoints: {
      webhook: 'pages/api/webhooks/stripe.js', baseWebhook: 'tests/security/.tmp/live-webhook.js',
      settings: 'pages/api/admin/settings/order-confirmation.js', manual: 'pages/api/email/order.js',
    },
    alias: { stripe: fake, resend: fake, '@prisma/client': fake, '@prisma/adapter-pg': fake, pg: fake, 'next-auth': auth, 'next-auth/next': auth, 'next-auth/providers/credentials': auth },
    external: ['@supabase/supabase-js', 'micro'],
  });
  realFetch = globalThis.fetch;
  globalThis.fetch = database;
  const load = name => require(join(out, `${name}.cjs`)).default;
  [webhook, baseWebhook, settingsApi, manualMailApi] = ['webhook', 'baseWebhook', 'settings', 'manual'].map(load);
});
after(() => { globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); rmSync(out, { recursive: true, force: true }); });

beforeEach(() => {
  broken = null;
  buckets = new Map();
  globalThis.__mails = [];
  globalThis.__rejectTo = null;
  globalThis.__loseTo = null;
  globalThis.__throwTo = null;
  globalThis.__session = null;
  delete process.env.EMAILS_ENABLED;
  delete process.env.DISABLE_EMAILS;
  tables = {
    simple_orders: [{ id: '00000000-0000-4000-8000-000000000001', order_number: 'DRAFT-aaaaaaaa', stripe_session_id: 'cs_test_1', status: 'pending',
      items: [], total_amount_cents: 1990, created_at: '2026-01-01T10:00:00.000Z', email_status: 'pending', email_last_error: null, customer_email_sent_at: null, admin_email_sent_at: null }],
  };
});

const answer = () => {
  const res = { code: 200, body: undefined, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } };
  return res;
};
async function call(handler, method, body, headers = {}) {
  const res = answer();
  await handler({ method, body, headers, query: {}, cookies: {} }, res);
  return res;
}
async function paid(handler = webhook, eventId = 'evt_1') {
  const event = { id: eventId, type: 'checkout.session.completed', livemode: false, data: { object: {
    id: 'cs_test_1', payment_status: 'paid', amount_total: 1990, currency: 'eur', metadata: {}, customer_details: { email: CUSTOMER } } } };
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(event))]), { method: 'POST', headers: { 'stripe-signature': 'test-signature' } });
  const res = answer();
  await handler(req, res);
  return res;
}
const order = () => tables.simple_orders[0];
const mailsTo = address => globalThis.__mails.filter(m => [m.to].flat().includes(address)).length;
// as the admin page writes it: "on again" carries the moment until which it was off
const stored = name => new Map([['shop-settings', { public: false, names: [`order-confirmation/${name}`] }]]);
const switchRow = enabled => stored(`${new Date().toISOString().replaceAll(':', '-')}_${enabled ? 'on' : 'off'}`);
const saved = () => [...buckets.values()].flatMap(b => b.names);
const markLost = (method, table, body) => method === 'PATCH' && table === 'simple_orders' && 'email_status' in (body || {});

// ---------- cases ----------
test('default on: no row sends both mails, as on the live state', async () => {
  assert.equal((await paid()).code, 200);
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
  assert.equal(order().email_status, 'sent');
});
test('nothing saved yet: on, and the first save creates one private store', async () => {
  await paid();
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
  globalThis.__session = { user: { id: 'u1', role: 'ADMIN' } };
  const read = await call(settingsApi, 'GET');
  assert.deepEqual([read.body.state, read.body.available, buckets.size], ['on', true, 0]);
  assert.equal((await call(settingsApi, 'PUT', { enabled: false })).body.state, 'off');
  assert.deepEqual([...buckets.values()].map(bucket => bucket.public), [false]);
});
test('a missing store reported as an error still means on', async () => {
  broken = (method, table, path) => table === 'storage' && path.includes('/object/list/');
  await paid();
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
});
test('deliberately off: only the customer mail is held, the shop notice is unchanged', async () => {
  buckets = switchRow(false);
  assert.equal((await paid()).code, 200);
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [0, 1]);
  assert.equal(order().status, 'paid');
  assert.equal(order().email_status, 'disabled');
  assert.equal(order().customer_email_sent_at, null);
});
test('repetition: same event again after switching on again sends nothing', async () => {
  buckets = switchRow(false);
  await paid();
  buckets = switchRow(true);
  await paid();
  await paid(webhook, 'evt_2');
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [0, 1]);
});
test('repetition with the switch on: one mail each', async () => {
  await paid();
  await paid();
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
});
test('the gap of 1347: every status write lost while off, then on again, delivered three times', async () => {
  buckets = switchRow(false);
  broken = markLost;
  await paid();
  assert.equal(order().email_last_error, null);
  broken = null;
  buckets = switchRow(true);
  for (const id of ['evt_1', 'evt_1', 'evt_2']) await paid(webhook, id);
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [0, 1]);
  assert.equal(order().email_status, 'disabled');
});
test('off and on again through the admin page keeps older orders back and serves newer ones', async () => {
  globalThis.__session = { user: { id: 'u1', role: 'ADMIN' } };
  await call(settingsApi, 'PUT', { enabled: false });
  await call(settingsApi, 'PUT', { enabled: true });
  await paid();
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [0, 1]);
  tables.simple_orders[0] = { ...order(), created_at: new Date(Date.now() + 3600e3).toISOString(), email_status: 'pending', email_last_error: null, admin_email_sent_at: null, stripe_event_id: null };
  await paid(webhook, 'evt_new');
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 2]);
});
test('saving the switch is interrupted: it stays off', async () => {
  buckets = switchRow(false);
  globalThis.__session = { user: { id: 'u1', role: 'ADMIN' } };
  broken = (method, table, path) => table === 'storage' && method === 'POST' && path.includes('/object/shop-settings/');
  assert.equal((await call(settingsApi, 'PUT', { enabled: true })).code, 503);
  broken = null;
  await paid();
  assert.equal(mailsTo(CUSTOMER), 0);
});
test('interrupted between claim and send: no automatic second try, a person checks', async () => {
  order().customer_email_sent_at = '2026-01-01T10:01:00.000Z';
  await paid();
  await paid();
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [0, 1]);
  assert.equal(order().email_status, 'review');
});
test('unknown: a row the admin page did not write, or an order without date after an off period', async () => {
  buckets = stored('made-by-hand');
  assert.ok((await paid()).code >= 500);
  assert.equal(mailsTo(CUSTOMER), 0);
  buckets = switchRow(true);
  delete order().created_at;
  await paid();
  assert.equal(mailsTo(CUSTOMER), 0);
});
test('unchanged: shop notice fails after the confirmation went out, retry ends as sent with one each', async () => {
  globalThis.__rejectTo = SHOP;
  assert.ok((await paid()).code >= 500);
  globalThis.__rejectTo = null;
  assert.equal((await paid()).code, 200);
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
  assert.equal(order().email_status, 'sent');
});
test('unchanged: a rejected confirmation is retried', async () => {
  globalThis.__rejectTo = CUSTOMER;
  assert.ok((await paid()).code >= 500);
  globalThis.__rejectTo = null;
  await paid();
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
});
test('switch unreadable: customer mail waits, Stripe is asked to retry, then it goes out once', async () => {
  broken = (method, table) => table === 'storage';
  assert.ok((await paid()).code >= 500);
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [0, 1]);
  broken = null;
  assert.equal((await paid()).code, 200);
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
});
test('lost status feedback: final status write fails, nothing is sent twice and nothing is called confirmed', async () => {
  broken = (method, table, body) => method === 'PATCH' && table === 'simple_orders' && body?.email_status === 'sent';
  await paid();
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
  assert.notEqual(order().email_status, 'sent');
  broken = null;
  await paid();
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
  assert.equal(order().email_status, 'review'); // sent, but the proof was lost
});
test('lost status feedback while off: the early mark is lost, the final one keeps the order held', async () => {
  buckets = switchRow(false);
  let lost = false;
  broken = (method, table, body) => !lost && method === 'PATCH' && body?.email_status === 'disabled' && (lost = true);
  await paid();
  buckets = switchRow(true);
  await paid();
  assert.equal(mailsTo(CUSTOMER), 0);
});
test('manual mail call respects the switch', async () => {
  globalThis.__session = { user: { id: 'u1', role: 'ADMIN' } };
  buckets = switchRow(false);
  const res = await call(manualMailApi, 'POST', { orderId: order().id, customerEmail: CUSTOMER, items: [] });
  assert.equal(res.body.held, true);
  assert.equal(globalThis.__mails.length, 0);
});
test('roles: only ADMIN reads or changes the switch', async () => {
  for (const [session, expected] of [[null, 401], [{ user: { role: 'STAFF' } }, 403], [{ user: { role: 'SUPPORT' } }, 403]]) {
    globalThis.__session = session;
    for (const method of ['GET', 'PUT']) {
      const res = await call(settingsApi, method, { enabled: false });
      assert.equal(res.code, expected, `${session?.user.role || 'no session'} ${method}`);
    }
  }
  assert.equal(saved().length, 0);
  globalThis.__session = { user: { id: 'u1', role: 'ADMIN' } };
  assert.equal((await call(settingsApi, 'PUT', { enabled: 'false' })).code, 400);
  assert.equal((await call(settingsApi, 'PUT', { enabled: false })).body.state, 'off');
});
test('old configuration: EMAILS_ENABLED=false changes nothing', async () => {
  process.env.EMAILS_ENABLED = 'false';
  await paid();
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
});
test('old configuration: DISABLE_EMAILS=true still holds both, as on the live state', async () => {
  process.env.DISABLE_EMAILS = 'true';
  await paid();
  assert.equal(globalThis.__mails.length, 0);
});
test('way back: the live handler ignores the switch and sends as before', async () => {
  buckets = switchRow(false);
  await paid(baseWebhook);
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
});

// ---------- unknown delivery, manual send, way back ----------
for (const mode of ['__loseTo', '__throwTo']) {
  test(`answer lost (${mode}): handed over once, never repeated, neither sent nor failed`, async () => {
    globalThis[mode] = CUSTOMER;
    await paid();
    globalThis[mode] = null;
    await paid();
    await paid(webhook, 'evt_2');
    assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
    assert.equal(order().email_status, 'review');
    assert.notEqual(order().customer_email_sent_at, null);
  });
}
test('answer lost and shop notice rejected: only the shop notice is retried', async () => {
  globalThis.__loseTo = CUSTOMER;
  globalThis.__rejectTo = SHOP;
  assert.ok((await paid()).code >= 500);
  globalThis.__rejectTo = null;
  await paid();
  assert.deepEqual([mailsTo(CUSTOMER), mailsTo(SHOP)], [1, 1]);
  assert.equal(order().email_status, 'review');
});
test('manual send: refused without a look, unknown answer is not a success and not remembered as sent', async () => {
  globalThis.__session = { user: { id: 'u1', role: 'ADMIN' } };
  order().email_status = 'review';
  const body = { orderId: order().id, customerEmail: CUSTOMER, items: [] };
  assert.equal((await call(manualMailApi, 'POST', body)).code, 409);
  assert.equal(globalThis.__mails.length, 0);
  globalThis.__loseTo = CUSTOMER;
  const res = await call(manualMailApi, 'POST', { ...body, checked: true });
  assert.deepEqual([res.code, res.body.success, res.body.unknown], [202, false, true]);
  assert.equal((await call(manualMailApi, 'POST', body)).code, 409);
});
test('way back: the list names exactly the paid orders the live code could still mail, and changes nothing', async () => {
  globalThis.__session = { user: { id: 'u1', role: 'ADMIN' } };
  const paidAt = '2026-01-01T10:00:00.000Z';
  tables.simple_orders = [
    { id: 'a', order_number: 'UO-A', paid_at: paidAt, email_status: 'disabled', customer_email_sent_at: null },
    { id: 'b', order_number: 'UO-B', paid_at: paidAt, email_status: 'review', customer_email_sent_at: paidAt },
    { id: 'c', order_number: 'UO-C', paid_at: null, email_status: 'pending', customer_email_sent_at: null },
  ];
  const before = structuredClone(tables.simple_orders);
  const res = await call(settingsApi, 'GET');
  assert.deepEqual(res.body.rollback, { count: 1, complete: true, orders: ['UO-A'] });
  assert.deepEqual(tables.simple_orders, before);
  broken = (method, table) => table === 'simple_orders';
  assert.equal((await call(settingsApi, 'GET')).body.rollback, null);
});
test('way back: the live handler does not repeat a claimed, unknown confirmation', async () => {
  globalThis.__loseTo = CUSTOMER;
  await paid();
  globalThis.__loseTo = null;
  await paid(baseWebhook);
  assert.equal(mailsTo(CUSTOMER), 1);
});
