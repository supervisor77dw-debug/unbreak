// The success page works without a login, so it gets no full address or name. No network, no secrets.
// Run: node --test tests/security/order-lookup.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const out = join(root, 'node_modules/.cache/order-lookup-tests');
rmSync(out, { recursive: true, force: true });
const win = process.platform === 'win32';
const build = spawnSync(win ? 'npx.cmd' : 'npx', [
  '--yes', 'esbuild@0.25.0', 'bySession=pages/api/order/by-session.js', 'finalize=pages/api/checkout/finalize.js',
  '--bundle', '--platform=node', '--format=cjs', '--log-level=error', `--outdir=${out}`, '--out-extension:.js=.cjs',
  `--alias:@supabase/supabase-js=${join(here, 'fakes/order-db.cjs')}`, `--alias:stripe=${join(here, 'fakes/order-stripe.cjs')}`,
], { cwd: root, stdio: 'inherit', shell: win });
assert.equal(build.status, 0, 'bundling failed');

Object.assign(process.env, {
  SUPABASE_URL: 'http://db.invalid', NEXT_PUBLIC_SUPABASE_URL: 'http://db.invalid',
  SUPABASE_SERVICE_ROLE_KEY: 'service-test-key', STRIPE_SECRET_KEY_TEST: 'sk_test_fake',
});
const require = createRequire(import.meta.url);
async function call(name, req) {
  const res = { status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await require(join(out, `${name}.cjs`)).default({ headers: {}, query: {}, body: {}, ...req }, res);
  return res;
}
const get = (session_id) => call('bySession', { method: 'GET', query: { session_id } });
const done = () => call('finalize', { method: 'POST', body: { session_id: 'cs_test_artificial' } });
const noPersonalData = (body) => {
  const text = JSON.stringify(body);
  assert.equal(text.includes('erika@'), false, 'full address');
  assert.equal(text.includes('Beispiel'), false, 'name');
};

test('guest still sees order number, total and a recognisable address', async () => {
  const { code, body } = await get('cs_test_artificial');
  assert.equal(code, 200);
  assert.equal(body.order_number, 'UO-TEST');
  assert.equal(body.total_amount_cents, 5990);
  assert.equal(body.customer_email, 'e***@example.test');
});
test('lookup gives no full address or name', async () => noPersonalData((await get('cs_test_artificial')).body));
test('unknown or malformed session IDs return no order', async () => {
  assert.equal((await get('cs_other')).body.found, false);
  assert.equal((await get('x')).code, 400);
  assert.equal((await get(['cs_a', 'cs_b'])).code, 400);
});
test('finalize still confirms payment and clears the cart', async () => {
  const { code, body } = await done();
  assert.equal(code, 200);
  assert.equal(body.cleared, true);
  assert.equal(body.order_number, 'UO-TEST');
  assert.equal(body.customer_email, 'e***@example.test');
});
test('finalize gives no full address or name', async () => noPersonalData((await done()).body));
