import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

for (const level of ['log', 'info', 'warn', 'error']) console[level] = () => {};

const SERVICE_KEY = 'service_role_value';
Object.assign(process.env, {
  SUPABASE_URL: 'https://example.supabase.co',
  NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  STRIPE_SECRET_KEY: 'sk_test_value',
  STRIPE_SECRET_KEY_TEST: 'sk_test_value',
  STRIPE_CHECKOUT_MODE: 'test',
  NEXTAUTH_SECRET: 'test-only-secret',
  DATABASE_URL: 'postgresql://u:p@localhost:1/db',
});

// ---------------------------------------------------------------- in-memory Supabase
let db;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input);
  const headers = new Headers(init.headers);

  if (url.pathname === '/auth/v1/token') {
    const { email } = JSON.parse(init.body);
    const user = db.authUsers[email];
    if (!user) return json({ error: 'invalid_grant', error_description: 'bad' }, 400);
    return json({
      access_token: `user-token-${user.id}`,
      refresh_token: 'refresh',
      token_type: 'bearer',
      expires_in: 3600,
      user,
    });
  }

  const table = url.pathname.replace('/rest/v1/', '');
  if ((init.method || 'GET') === 'POST') {
    const rows = [].concat(JSON.parse(init.body));
    (db.tables[table] ||= []).push(...rows);
    return json(headers.get('accept')?.includes('pgrst.object') ? rows[0] : rows, 201);
  }
  if (table === db.brokenTable) return json({ code: 'XX000', message: 'lookup failed' }, 500);

  let rows = db.tables[table] || [];
  // RLS: admin_users is only readable with the service role key
  if (table === 'admin_users' && headers.get('authorization') !== `Bearer ${SERVICE_KEY}`) rows = [];
  for (const [column, filter] of url.searchParams) {
    if (filter.startsWith('eq.')) rows = rows.filter(r => String(r[column]) === filter.slice(3));
  }
  if (!headers.get('accept')?.includes('pgrst.object')) return json(rows);
  return rows.length === 1 ? json(rows[0]) : json({ code: 'PGRST116', message: 'no row' }, 406);
};

const require = createRequire(join(process.env.SECURITY_BUILD, 'x.cjs'));
const checkout = require('./checkout.cjs').default;
const { authOptions } = require('./nextauth.cjs');
const { requireAuth } = require('./authHelpers.cjs');
const { encode } = require('next-auth/jwt');

beforeEach(() => {
  globalThis.__stripeSessions = [];
  db = {
    authUsers: {},
    brokenTable: null,
    tables: {
      pricing_configs: [
        { variant: 'glass_holder', active: true, version: 't', base_price_cents: 4990,
          color_prices: { base: { mint: 500 }, arm: { red: 300 }, module: {}, pattern: {} }, finish_prices: {} },
        { variant: 'bottle_holder', active: true, version: 't', base_price_cents: 3990,
          color_prices: { pattern: { purple: 700 } }, finish_prices: {} },
      ],
      products: [{ id: 'p-gel', sku: 'Nana_Gel', base_price_cents: 595, active: true, name: 'Gel' }],
      shipping_rates: [{ country_code: 'DE', price_net: 490, active: true }],
    },
  };
});

// ---------------------------------------------------------------- checkout price
async function buy(item) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    setHeader() {},
    json(body) { this.body = body; return this; },
  };
  await checkout({ method: 'POST', headers: {}, body: { items: [item] } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const [line] = globalThis.__stripeSessions[0].line_items;
  return { amount: line.price_data.unit_amount, product: line.price_data.product_data,
    order: db.tables.simple_orders[0] };
}

const glass = (config, extra = {}) => ({
  product_id: 'glass_configurator', sku: 'UNBREAK-GLAS-01', configured: true, quantity: 1, config, ...extra,
});
const COLORS = { base: 'mint', arm: 'red', module: 'black', pattern: 'black' };

test('configured glass holder is charged base price plus colour surcharges', async () => {
  const { amount } = await buy(glass({ variant: 'glass_holder', colors: COLORS }));
  assert.equal(amount, 4990 + 500 + 300);
});

test('configured bottle holder is charged the bottle holder price', async () => {
  const { amount } = await buy(glass({ variant: 'bottle_holder', colors: { pattern: 'purple' } }));
  assert.equal(amount, 3990 + 700);
});

test('fee and price fields from the request never change the amount', async () => {
  const injected = { customFeeCents: -5000, productType: 'bottle_holder', price_cents: 1 };
  const { amount } = await buy(glass(
    { variant: 'glass_holder', colors: COLORS, ...injected,
      config: { colors: {} } },
    { ...injected, unit_amount: 1 },
  ));
  assert.equal(amount, 5790);
});

test('variant "standard" from config-return is priced as glass holder', async () => {
  const { amount } = await buy(glass({ variant: 'standard', colors: COLORS }, { sku: 'glass_configurator' }));
  assert.equal(amount, 5790);
});

test('the configurator price cannot be attached to another product', async () => {
  const { amount } = await buy({ product_id: 'p-gel', sku: 'Nana_Gel', configured: true, quantity: 1,
    config: { colors: COLORS } });
  assert.equal(amount, 595);
});

test('a configured item cannot carry another product sku or name', async () => {
  const { product, order } = await buy(glass({ variant: 'glass_holder', colors: COLORS },
    { sku: 'Nana_Gel', name: 'Gratisartikel' }));
  assert.equal(product.metadata.sku, 'UNBREAK-GLAS-01');
  assert.equal(order.items[0].sku, 'UNBREAK-GLAS-01');
  assert.equal(order.items[0].name, 'Glashalter (konfiguriert)');
});

// ---------------------------------------------------------------- admin role
const authorize = email =>
  authOptions.providers[0].options.authorize({ email, password: 'pw' });

function account(id, row, metadata = {}) {
  db.authUsers[`${id}@example.org`] = { id, email: `${id}@example.org`, user_metadata: metadata };
  if (row) (db.tables.admin_users ||= []).push({ id, name: id, isActive: true, ...row });
  return `${id}@example.org`;
}

for (const role of ['ADMIN', 'STAFF', 'SUPPORT']) {
  test(`an active admin_users entry signs in as ${role}`, async () => {
    const user = await authorize(account('u1', { role }));
    assert.equal(user.role, role);
  });
}

test('the lookup still uses the service role after other people signed in', async () => {
  account('outsider', null);
  await authorize('outsider@example.org').catch(() => {});
  assert.equal((await authorize(account('owner', { role: 'ADMIN' }))).role, 'ADMIN');
});

const rejected = [
  ['no admin_users entry', () => account('x', null)],
  ['self-assigned user_metadata role', () => account('x', null, { role: 'ADMIN' })],
  ['entry without role', () => account('x', { role: null }, { role: 'ADMIN' })],
  ['unknown role', () => account('x', { role: 'CUSTOMER' })],
  ['deactivated entry', () => account('x', { role: 'ADMIN', isActive: false })],
  ['failing admin_users lookup', () => { db.brokenTable = 'admin_users'; return account('x', { role: 'ADMIN' }); }],
];
for (const [name, setup] of rejected) {
  test(`sign-in is refused: ${name}`, async () => {
    await assert.rejects(authorize(setup()));
  });
}

async function sessionFor(role) {
  const token = await encode({ token: { id: 'u1', email: 'u1@example.org', role }, secret: 'test-only-secret' });
  const req = { headers: {}, cookies: { 'next-auth.session-token': token } };
  return requireAuth(req, { getHeader() {}, setHeader() {} });
}

test('a session without a role is not treated as admin', async () => {
  assert.equal(await sessionFor(undefined), null);
});

test('a session with role ADMIN is accepted', async () => {
  assert.equal((await sessionFor('ADMIN')).role, 'ADMIN');
});

// ---------------------------------------------------------------- rights per admin route
const ALL = ['ADMIN', 'STAFF', 'SUPPORT'];
const EDITORS = ['ADMIN', 'STAFF'];
const routes = [
  ['ordersList', 'GET', ALL],
  ['orderDetail', 'GET', ALL],
  ['orderDetail', 'PATCH', EDITORS],
  ['ordersExport', 'GET', EDITORS],
  ['stats', 'GET', ALL],
  ['customersList', 'GET', ALL],
  ['customerDetail', 'GET', ALL],
  ['testCheckout', 'POST', ['ADMIN']],
  // tickets must follow admin_users (session role), not the legacy profiles.role
  ['ticketsList', 'GET', ALL],
  ['ticketDetail', 'GET', ALL],
  ['ticketMessages', 'POST', ALL],
];

async function call(route, method, role) {
  const handler = require(`./${route}.cjs`).default;
  const cookies = {};
  if (role) {
    cookies['next-auth.session-token'] = await encode({
      token: { id: 'u1', email: 'u1@example.org', role }, secret: 'test-only-secret' });
  }
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    setHeader() {}, getHeader() {},
    json() { return this; }, send() { return this; }, end() { return this; },
  };
  await handler({ method, headers: {}, cookies, query: { id: 'x' }, body: {} }, res);
  return res.statusCode;
}

for (const [route, method, allowed] of routes) {
  test(`${method} ${route}: only ${allowed.join(', ')}`, async () => {
    assert.equal(await call(route, method), 401, 'without session');
    for (const role of ALL) {
      const status = await call(route, method, role);
      if (allowed.includes(role)) assert.ok(![401, 403].includes(status), `${role} got ${status}`);
      else assert.equal(status, 403, role);
    }
  });
}

// ---------------------------------------------------------------- Verwaltung: Designs, Komponenten, Produktion
async function adminCall(name, { method = 'GET', role, query = {}, body, headers = {} } = {}) {
  const cookies = {};
  if (role) cookies['next-auth.session-token'] = await encode({
    token: { id: 'u1', name: 'Syn', email: 'a@example.invalid', role }, secret: 'test-only-secret' });
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    setHeader() {}, getHeader() {},
    json(value) { this.body = value; return this; }, end() { return this; },
  };
  await require(`./${name}.cjs`).default({ method, headers, cookies, query, body }, res);
  return res.statusCode;
}

for (const name of ['designs', 'components', 'production']) {
  test(`${name}: signed-in admin area roles can read`, async () => {
    for (const role of ['ADMIN', 'STAFF', 'SUPPORT']) assert.equal(await adminCall(name, { role }), 200, role);
  });
  test(`${name}: no session, other role or a bare bearer token is rejected`, async () => {
    assert.equal(await adminCall(name), 401);
    assert.equal(await adminCall(name, { role: 'USER' }), 401);
    assert.equal(await adminCall(name, { headers: { authorization: 'Bearer anything' } }), 401);
  });
}

test('production status can be changed by ADMIN and STAFF only', async () => {
  db.tables.production_queue = [{ id: 'q1', production_status: 'pending' }];
  const patch = role => adminCall('productionItem', { method: 'PATCH', role, query: { id: 'q1' }, body: { production_status: 'completed' } });
  assert.equal(await patch('ADMIN'), 200);
  assert.equal(await patch('STAFF'), 200);
  assert.equal(await patch('SUPPORT'), 403);
  assert.equal(await patch(), 401);
});

// ---------------------------------------------------------------- version.js keeps browser data
function visit(stored) {
  const store = initial => ({
    data: { ...initial },
    getItem(k) { return k in this.data ? this.data[k] : null; },
    setItem(k, v) { this.data[k] = String(v); },
    removeItem(k) { delete this.data[k]; },
    clear() { this.data = {}; },
  });
  let reloads = 0;
  const context = {
    localStorage: store(stored), sessionStorage: store({}), console: { log() {} }, URLSearchParams,
    document: { readyState: 'complete', querySelectorAll: () => [], addEventListener() {} },
    window: { location: { hostname: 'localhost', search: '', reload() { reloads++; } } },
  };
  vm.runInNewContext(readFileSync('public/version.js', 'utf8'), context);
  return { data: context.localStorage.data, reloads };
}
const kept = { 'sb-project-auth-token': 'session', unbreak_cart: '[1]', unbreakone_lang: 'en' };

test('a first visit keeps the sign-in, the cart and the language', () => {
  const { data, reloads } = visit(kept);
  for (const [key, value] of Object.entries(kept)) assert.equal(data[key], value, key);
  assert.ok(data.unbreakone_version);
  assert.equal(reloads, 0);
});

test('a new version reloads the page once and keeps the sign-in and the cart', () => {
  const { data, reloads } = visit({ ...kept, unbreakone_version: '0.0.1' });
  for (const [key, value] of Object.entries(kept)) assert.equal(data[key], value, key);
  assert.equal(reloads, 1);
});
