// Bundles the real API handlers and runs the security regression tests. Supabase is the
// real client talking to an in-memory fetch, only Stripe is faked. No network, no secrets.
// Usage: node tests/security/run.mjs
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
// Inside node_modules so that the external packages resolve from the bundles
const out = join(root, 'node_modules/.cache/security-tests');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const entries = {
  checkout: 'pages/api/checkout/standard.js',
  nextauth: 'pages/api/auth/[...nextauth].js',
  authHelpers: 'lib/auth-helpers.js',
  ordersList: 'pages/api/admin/orders/index.js',
  orderDetail: 'pages/api/admin/orders/[id].js',
  ordersExport: 'pages/api/admin/orders/export.js',
  stats: 'pages/api/admin/stats.js',
  customersList: 'pages/api/admin/customers/index.js',
  customerDetail: 'pages/api/admin/customers/[id].js',
  testCheckout: 'pages/api/admin/test-checkout.js',
  ticketsList: 'pages/api/admin/tickets.js',
  ticketDetail: 'pages/api/admin/tickets/[id].js',
  ticketMessages: 'pages/api/admin/tickets/[id]/messages.js',
  designs: 'pages/api/admin/designs.js',
  components: 'pages/api/admin/components.js',
  production: 'pages/api/admin/production.js',
  productionItem: 'pages/api/admin/production/[id].js',
};

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
// One esbuild call for all entries: starting npx once per handler is slow
const build = spawnSync(npx, [
  '--yes', 'esbuild@0.25.0',
  ...Object.entries(entries).map(([name, entry]) => `${name}=${entry}`),
  '--bundle', '--platform=node', '--format=cjs', '--log-level=warning',
  `--outdir=${out}`, '--out-extension:.js=.cjs',
  `--alias:stripe=${join(here, 'fakes/stripe.cjs')}`,
  '--external:@supabase/supabase-js', '--external:next-auth',
  '--external:@prisma/client', '--external:@prisma/adapter-pg', '--external:pg',
], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
if (build.status !== 0) process.exit(build.status ?? 1);

const result = spawnSync(process.execPath, ['--test', join(here, 'security.test.mjs')], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, SECURITY_BUILD: out },
});
process.exit(result.status ?? 1);
