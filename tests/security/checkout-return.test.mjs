// The way back from payment, and the mail switch, in the built app. Stripe and Resend are fakes,
// the database is a throwaway, only the own machine is reachable. Fake data only.
// Build with NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54329, start on port 3950 with
// NODE_OPTIONS="--require ./tests/security/fixtures/fake-providers.cjs", PROVIDER_LOG=<file>,
// SUPABASE_URL as above, NEXTAUTH_SECRET=test-only, STRIPE_SECRET_KEY_TEST=sk_test_fake,
// STRIPE_WEBHOOK_SECRET=whsec_fake, RESEND_API_KEY=fake, EMAIL_FROM_ORDERS and ADMIN_ORDER_EMAIL
// as @example.invalid addresses, then
//   PROVIDER_LOG=<same file> node --test tests/security/checkout-return.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from '@playwright/test';
import { encode } from 'next-auth/jwt';
import { startShopDb } from './fixtures/shop-rest.mjs';

const BASE = process.env.BASE_URL || 'http://localhost:3950';
const ACCOUNTS = Object.fromEntries(['ADMIN', 'STAFF'].map((role, i) => [`00000000-0000-4000-8000-00000000000${i + 1}`, { name: `Test ${role}`, role, isActive: true }]));
const idOf = role => Object.keys(ACCOUNTS).find(id => ACCOUNTS[id].role === role);
const BUNDLE = '10000000-0000-4000-8000-000000000001', PRESET = '20000000-0000-4000-8000-000000000001';
const CART = JSON.stringify([{ product_id: 'p2', sku: 'SYN-FLASCHE', name: 'Syn Flaschenhalter', price: 1900, quantity: 1 }]);
let app, browser, visitor, page;
const errors = [];
const shot = (tab, name) => (process.env.SHOTS ? tab.screenshot({ path: `${process.env.SHOTS}/${name}.png` }) : null);
const log = kind => (existsSync(process.env.PROVIDER_LOG) ? readFileSync(process.env.PROVIDER_LOG, 'utf8').split('\n').filter(Boolean).map(JSON.parse) : []).filter(e => e.kind === kind);
const rows = async sql => (await app.db.query(sql)).rows;
const post = (path, body, headers = {}) => fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const local = url => url.replace(/^https?:\/\/[^/]+/, BASE); // the success address, on the own machine
const text = async () => (await page.locator('body').innerText()).replace(/\u00a0/g, ' ');
const cartNow = () => page.evaluate(() => localStorage.getItem('unbreak_cart') || '');
const fillCart = () => page.evaluate(value => localStorage.setItem('unbreak_cart', value), CART);

before(async () => {
  app = await startShopDb(id => ACCOUNTS[id] || null, 54329);
  await app.db.exec(`INSERT INTO bundles (id, title_de, title_en, price_cents, items_json) VALUES ('${BUNDLE}', 'Gastro Set', 'Gastro Kit', 4900, '[{"sku":"SYN-GLAS","qty":4}]');
    INSERT INTO presets (id, title_de, title_en, price_cents, product_sku, config_json) VALUES ('${PRESET}', 'Schwarz Gold', 'Black Gold', 3950, 'SYN-GLAS', '{"finish":"matte"}');`);
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
  visitor = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-DE' });
  page = await visitor.newPage(); page.setDefaultTimeout(6000); page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${BASE}/cart`);
});
after(async () => { await browser?.close(); await app?.stop(); });

const WAYS = {
  cart: () => ['/api/checkout/standard', { items: [{ product_id: 'p2', sku: 'SYN-FLASCHE', quantity: 1 }] }],
  bundle: () => ['/api/checkout/bundle', { bundle_id: BUNDLE }],
  preset: () => ['/api/checkout/preset', { preset_id: PRESET }],
};
async function start(way, extra = {}) {
  const [path, body] = WAYS[way]();
  const res = await post(path, { ...body, ...extra });
  assert.equal(res.status, 200, `${way}: ${await res.clone().text()}`);
  return log('session').at(-1);
}
const back = session => local(session.data.success_url.replace('{CHECKOUT_SESSION_ID}', session.id));
const finalized = () => page.waitForResponse(res => res.url().endsWith('/api/checkout/finalize'));
const pay = (session, eventId) => post('/api/webhooks/stripe', { id: eventId, type: 'checkout.session.completed', livemode: false, data: { object: {
  id: session.id, payment_status: 'paid', amount_total: session.data.line_items.reduce((s, l) => s + l.price_data.unit_amount * l.quantity, 0), currency: 'eur', payment_intent: 'pi_' + eventId, metadata: session.data.metadata,
  customer_details: { email: 'kunde@example.invalid', name: 'Erika Beispiel' } } } }, { 'stripe-signature': 'test-signature' });
const mails = () => log('mail').filter(m => String(m.to).includes('kunde@')).length;

for (const way of ['cart', 'bundle', 'preset']) {
  test(`${way}: paid, back on a page that loads, confirmed, reload changes nothing`, async () => {
    const session = await start(way);
    await fillCart();
    const answer = finalized();
    const res = await page.goto(back(session));
    assert.equal(res.status(), 200, `${session.data.success_url} must not be a dead page`);
    assert.equal((await answer).status(), 200, 'the order is found after paying');
    await page.getByText(/UO-|DRAFT-/).waitFor();
    if (way === 'cart') assert.doesNotMatch(await cartNow(), /SYN-FLASCHE/);
    else assert.match(await cartNow(), /SYN-FLASCHE/, 'buying an offer leaves the cart alone');
    const first = await pay(session, `evt_${way}`);
    assert.equal(first.status, 200, await first.text());
    assert.equal((await pay(session, `evt_${way}`)).status, 200);
    await fillCart(); // the visitor shops on, then reloads the success page
    const again = finalized();
    await page.reload();
    assert.equal((await again).status(), 200);
    await page.getByText(/UO-2026-/).waitFor();
    assert.match(await cartNow(), /SYN-FLASCHE/, 'a reload must not empty a newly filled cart');
    const [order] = await rows(`SELECT * FROM simple_orders WHERE stripe_session_id = '${session.id}'`);
    assert.equal(order.status, 'paid');
    assert.match(order.order_number, /^UO-/);
  });
}
test('one confirmation per paid order, also when the event comes twice', () => assert.equal(mails(), 3));

test('an address already handed to Stripe still works: /success.html leads to the same order', async () => {
  const [order] = await rows("SELECT * FROM simple_orders WHERE order_type = 'bundle' AND status = 'paid'");
  const res = await page.goto(`${BASE}/success.html?session_id=${order.stripe_session_id}`);
  assert.equal(res.status(), 200);
  assert.match(page.url(), new RegExp(`/success\\?session_id=${order.stripe_session_id}$`));
  await page.getByText(order.order_number).waitFor();
});

test('not paid: no success claim, the cart stays, the order stays open', async () => {
  for (const way of ['cart', 'bundle']) {
    const session = await start(way, { email: 'unpaid@example.invalid' });
    await fillCart();
    const answer = finalized();
    await page.goto(back(session));
    assert.equal((await answer).status(), 400);
    await page.getByRole('heading', { name: 'Zahlung nicht abgeschlossen' }).waitFor();
    assert.doesNotMatch(await text(), /Payment not completed|Vielen Dank|erfolgreich/i);
    await shot(page, 'offen');
    assert.match(await cartNow(), /SYN-FLASCHE/);
    await page.getByRole('button', { name: 'Zum Warenkorb' }).click();
    await page.waitForURL(`${BASE}/cart`);
    assert.equal((await rows(`SELECT status FROM simple_orders WHERE stripe_session_id = '${session.id}'`))[0].status, 'pending');
  }
});

test('opened without a payment reference: a plain note, no endless spinner', async () => {
  await page.goto(`${BASE}/success`);
  await page.getByRole('heading', { name: 'Keine Zahlung zugeordnet' }).waitFor();
  await shot(page, 'ohne-kennung');
});

test('cancelled payment leads to a page that exists, nothing is marked paid', async () => {
  for (const way of ['cart', 'bundle', 'preset']) {
    const session = await start(way);
    const res = await page.goto(local(session.data.cancel_url));
    assert.equal(res.status(), 200, session.data.cancel_url);
    assert.equal((await rows(`SELECT status FROM simple_orders WHERE stripe_session_id = '${session.id}'`))[0]?.status, 'pending', way);
  }
});

test('double click on the pay button starts one payment; after coming back the button works again', async () => {
  await page.goto(`${BASE}/cart`);
  await fillCart(); await page.reload();
  const button = page.getByRole('button', { name: /Zur Kasse|Weiterleitung/ });
  await button.waitFor();
  const before = log('session').length;
  await page.route('**/success?session_id=*', route => route.fulfill({ status: 204 })); // stay on the cart, as while Stripe loads
  await button.dblclick();
  await page.waitForTimeout(800);
  assert.equal(log('session').length - before, 1);
  await page.unroute('**/success?session_id=*');
  await page.goto(`${BASE}/cart`);
  await fillCart(); await page.reload(); await button.waitFor();
  // the browser's back button restores the page as it was left, with the button still busy
  await page.route('**/success?session_id=*', route => route.fulfill({ status: 204 }));
  await button.click();
  await page.waitForTimeout(800);
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.waitForTimeout(200);
  assert.equal(await button.isEnabled(), true, 'the pay button must work again');
  assert.match(await button.innerText(), /Zur Kasse/);
  await page.unroute('**/success?session_id=*');
});

test('mail switch: ADMIN turns it off and on without any database change, others cannot', async () => {
  const cookie = async role => ({ name: 'next-auth.session-token', url: BASE, value: await encode({ token: { id: idOf(role), name: `Test ${role}`, email: `${role.toLowerCase()}@example.invalid`, role }, secret: 'test-only' }) });
  const url = `${BASE}/api/admin/settings/order-confirmation`;
  const staff = { cookie: `next-auth.session-token=${(await cookie('STAFF')).value}`, 'content-type': 'application/json' };
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(url, { method: 'PUT', headers: staff, body: '{"enabled":false}' })).status, 403);
  assert.equal(app.buckets.size, 0, 'nothing exists before an admin saves');
  const admin = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'de-DE' });
  await admin.addCookies([await cookie('ADMIN')]);
  const tab = await admin.newPage(); tab.setDefaultTimeout(6000); tab.on('pageerror', e => errors.push(e.message));
  tab.on('dialog', dialog => dialog.accept());
  await tab.goto(`${BASE}/admin/emails`);
  await tab.locator('[data-state="on"]').waitFor();
  await tab.getByRole('button', { name: 'Ausschalten' }).click();
  await tab.locator('[data-state="off"]').waitFor();
  await shot(tab, 'admin-aus');
  assert.deepEqual([...app.buckets.values()].map(b => b.public), [false], 'one private store');
  const sent = mails(), shop = () => log('mail').filter(m => String(m.to).includes('shop@')).length, told = shop();
  assert.equal((await pay(await start('cart'), 'evt_off')).status, 200);
  assert.deepEqual([mails() - sent, shop() - told], [0, 1], 'customer held back, shop still told');
  await tab.getByRole('button', { name: 'Einschalten' }).click();
  await tab.locator('[data-state="on"]').waitFor();
  await tab.reload();
  await tab.locator('[data-state="on"]').waitFor();
  assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a phone');
  await admin.close();
});

test('nothing left the machine and no page threw', () => {
  assert.deepEqual(log('blocked').map(b => b.host), []);
  assert.deepEqual(errors, []);
});
