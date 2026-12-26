// The legacy /backend area is gone; old bookmarks land in /admin.
// Usage: node --test tests/security/retired-backend.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const exists = path => existsSync(new URL(`../../${path}`, import.meta.url));
const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('legacy backend pages and their modules are removed', () => {
  for (const path of ['pages/backend/index.js', 'pages/backend/products/index.js',
    'components/backend/BackendLayout.jsx', 'components/backend/ProductForm.jsx',
    'components/backend/ProductList.jsx', 'lib/auth-guard.js']) {
    assert.equal(exists(path), false, path);
  }
});

test('old backend addresses redirect to the admin area', async () => {
  const redirects = await require('../../next.config.js').redirects();
  const target = source => redirects.find(r => r.source === source);
  for (const [source, destination] of [['/backend', '/admin'], ['/backend/:path*', '/admin'],
    ['/admin/products-legacy', '/admin/products']]) {
    assert.deepEqual(target(source), { source, destination, permanent: false }, source);
  }
  assert.ok(!redirects.some(r => r.destination.startsWith('/backend')));
});

test('former shortcuts point to the admin products page', () => {
  for (const path of ['pages/my-products.js', 'pages/ops/products.js']) {
    assert.match(read(path), /router\.replace\('\/admin\/products'\)/, path);
  }
});
