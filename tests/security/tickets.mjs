// Bundles the ticket handlers and runs them with real Prisma against an in-memory Postgres
// (PGlite) built from prisma/schema.prisma. No network, no secrets, fake data only.
// Usage: node tests/security/tickets.mjs
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const out = join(root, 'node_modules/.cache/ticket-tests');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const win = process.platform === 'win32';
const build = spawnSync(win ? 'npx.cmd' : 'npx', [
  '--yes', 'esbuild@0.25.0',
  'list=pages/api/admin/tickets.js',
  'detail=pages/api/admin/tickets/[id].js',
  'messages=pages/api/admin/tickets/[id]/messages.js',
  '--bundle', '--platform=node', '--format=cjs', '--log-level=warning',
  `--outdir=${out}`, '--out-extension:.js=.cjs',
  '--external:@supabase/supabase-js', '--external:next-auth',
  '--external:@prisma/client', '--external:@prisma/adapter-pg', '--external:pg',
], { cwd: root, stdio: 'inherit', shell: win });
if (build.status !== 0) process.exit(build.status ?? 1);

const result = spawnSync(process.execPath, ['--test', '--test-force-exit', join(here, 'tickets.test.mjs')], {
  cwd: root, stdio: 'inherit', env: { ...process.env, TICKET_BUILD: out },
});
process.exit(result.status ?? 1);
