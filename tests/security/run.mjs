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
};

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
for (const [name, entry] of Object.entries(entries)) {
  const args = [
    '--yes', 'esbuild@0.25.0', entry,
    '--bundle', '--platform=node', '--format=cjs', '--log-level=warning',
    `--outfile=${join(out, `${name}.cjs`)}`,
    `--alias:stripe=${join(here, 'fakes/stripe.cjs')}`,
    '--external:@supabase/supabase-js', '--external:next-auth',
  ];
  const result = spawnSync(npx, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const result = spawnSync(process.execPath, ['--test', join(here, 'security.test.mjs')], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, SECURITY_BUILD: out },
});
process.exit(result.status ?? 1);
