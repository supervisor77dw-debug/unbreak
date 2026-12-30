// The part of PostgREST the shop, checkout, webhook and order administration use, on a throwaway
// Postgres (PGlite). Catalogue tables come from the migration draft, simple_orders from
// database/add-simple-orders.sql plus the columns the standard checkout writes. Fake data only.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFileSync(new URL(`../../../database/${path}`, import.meta.url), 'utf8');
const ORDERS = read('add-simple-orders.sql').match(/CREATE TABLE IF NOT EXISTS simple_orders \([\s\S]*?\n\);/)[0]
  .replace('uuid_generate_v4()', 'gen_random_uuid()').replace('REFERENCES auth.users(id) ON DELETE SET NULL', '');
const SCHEMA = `
  CREATE TABLE profiles (id uuid PRIMARY KEY);
  CREATE TABLE products (id text PRIMARY KEY, sku text UNIQUE, name text, name_de text, title_de text, active boolean,
    price_cents int, base_price_cents int, image_url text, shop_image_path text, highlights jsonb, badge_label text,
    description text, short_description_de text, created_at timestamptz DEFAULT now());
  CREATE TABLE shipping_rates (country_code text, price_net int, active boolean);
  ${ORDERS}
  ALTER TABLE simple_orders ADD order_number text UNIQUE, ADD public_id text UNIQUE, ADD items jsonb, ADD paid_at timestamptz,
    ADD customer_name text, ADD customer_phone text, ADD shipping_address jsonb, ADD billing_address jsonb,
    ADD price_breakdown_json jsonb, ADD metadata jsonb, ADD trace_id text, ADD snapshot_id text, ADD subtotal_cents int,
    ADD shipping_cents int, ADD tax_cents int, ADD fulfillment_status text, ADD notes text, ADD stripe_customer_id text,
    ADD email_status text, ADD email_last_error text, ADD stripe_event_id text, ADD customer_email_sent_at timestamptz,
    ADD admin_email_sent_at timestamptz, ADD customer_email_claim_id text, ADD admin_email_claim_id text;
  CREATE SEQUENCE order_numbers;
  CREATE ROLE service_role BYPASSRLS;`;

const ident = c => { if (!/^[a-z_]+$/.test(c)) throw Object.assign(new Error('column ' + c), { code: '42703' }); return c; };

// the part of Supabase Storage the mail switch uses
export function storage(buckets, path, raw, send) {
  if (path === 'bucket' && !raw) return send(200, [...buckets.keys()].map(name => ({ id: name, name })));
  if (path === 'bucket') { const { id, public: open } = JSON.parse(raw); if (buckets.has(id)) return send(400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }); buckets.set(id, { public: open, names: [] }); return send(200, { name: id }); }
  if (path.startsWith('object/list/')) {
    const { prefix } = JSON.parse(raw);
    const names = (buckets.get(path.slice(12))?.names || []).filter(n => n.startsWith(prefix + '/')).map(n => n.slice(prefix.length + 1));
    return send(200, names.sort().reverse().slice(0, 1).map(name => ({ name })));
  }
  const [, id, ...rest] = path.split('/');
  if (!buckets.has(id)) return send(400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
  buckets.get(id).names.push(rest.join('/'));
  return send(200, { Key: path.slice(7) });
}

export async function startShopDb(accountById, port) {
  const db = await PGlite.create();
  await db.exec(SCHEMA);
  await db.exec(readFileSync(new URL('./catalog-tables.sql', import.meta.url), 'utf8'));
  await db.exec(`INSERT INTO products (id, sku, name, name_de, title_de, active, price_cents, base_price_cents)
    VALUES ('p1', 'SYN-GLAS', 'Syn Glashalter', 'Syn Glashalter', 'Syn Glashalter', true, 1500, 1500),
           ('p2', 'SYN-FLASCHE', 'Syn Flaschenhalter', 'Syn Flaschenhalter', 'Syn Flaschenhalter', true, 1900, 1900),
           ('p3', 'SYN-ALT', 'Alt', 'Alt', 'Alt', false, 100, 100);
    INSERT INTO shipping_rates VALUES ('DE', 490, true);`);
  const control = { db, unknown: new Set(), fail: null, buckets: new Map() };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'content-range' };
    const single = String(req.headers.accept).includes('pgrst.object');
    const send = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...cors, ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)); };
    if (req.method === 'OPTIONS') return send(204);
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (url.pathname.startsWith('/auth/v1')) return send(401, { message: 'no session' });
    if (url.pathname.startsWith('/storage/v1/')) {
      if (control.fail?.(req.method, 'storage', url.pathname)) return send(500, { statusCode: '500', message: 'synthetic failure' });
      return storage(control.buckets, url.pathname.replace('/storage/v1/', ''), raw, send);
    }
    const table = url.pathname.replace('/rest/v1/', '');
    if (table === 'rpc/get_next_order_number') {
      const n = (await db.query("SELECT nextval('order_numbers')::int AS n")).rows[0].n;
      return send(200, `UO-2026-${String(n).padStart(6, '0')}`);
    }
    if (table === 'admin_users') {
      const row = accountById(url.searchParams.get('id')?.replace(/^eq\./, ''));
      return single ? send(row ? 200 : 406, row || { code: 'PGRST116' }) : send(200, row ? [row] : []);
    }
    if (!['bundles', 'presets', 'products', 'shipping_rates', 'simple_orders'].includes(table)) { control.unknown.add(table); return send(404, { code: '42P01', message: 'unknown table' }); }
    try {
      if (control.fail?.(req.method, table, raw)) return send(500, { code: 'XX000', message: 'synthetic failure' });
      const params = [];
      const value = v => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
      const bind = v => `$${params.push(v === 'true' ? true : v === 'false' ? false : v)}`;
      const body = raw ? [JSON.parse(raw)].flat()[0] : null;
      const set = req.method === 'PATCH' ? Object.entries(body).map(([k, v]) => `${ident(k)} = ${bind(value(v))}`).join(', ') : '';
      const filters = [];
      for (const [k, f] of url.searchParams) {
        if (['select', 'order', 'limit', 'offset', 'columns', 'on_conflict', 'or'].includes(k)) continue;
        const not = f.startsWith('not.'), [op, ...rest] = (not ? f.slice(4) : f).split('.'), v = rest.join('.');
        const sql = op === 'eq' ? `${ident(k)} = ${bind(v)}` : op === 'neq' ? `${ident(k)} <> ${bind(v)}`
          : op === 'is' && v === 'null' ? `${ident(k)} IS NULL` : op === 'like' ? `${ident(k)} LIKE ${bind(v.replaceAll('*', '%'))}`
          : op === 'in' ? `${ident(k)} IN (${v.slice(1, -1).split(',').map(x => bind(x.replace(/^"|"$/g, ''))).join(',')})` : null;
        if (!sql) throw new Error('filter ' + f);
        filters.push(not ? `NOT (${sql})` : sql);
      }
      const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
      let rows;
      if (req.method === 'GET' || req.method === 'HEAD') {
        const order = url.searchParams.get('order')?.split(',').map(o => { const [c, d] = o.split('.'); return `${ident(c)} ${d === 'desc' ? 'DESC' : 'ASC'}`; });
        rows = (await db.query(`SELECT * FROM ${table}${where}${order ? ` ORDER BY ${order}` : ''}`, params)).rows;
      } else if (req.method === 'POST') {
        const columns = Object.keys(body).map(ident);
        rows = (await db.query(`INSERT INTO ${table} (${columns}) VALUES (${columns.map(c => bind(value(body[c])))}) RETURNING *`, params)).rows;
      } else if (req.method === 'PATCH') rows = (await db.query(`UPDATE ${table} SET ${set}${where} RETURNING *`, params)).rows;
      else rows = (await db.query(`DELETE FROM ${table}${where} RETURNING *`, params)).rows;
      const total = rows.length, limit = url.searchParams.get('limit'), offset = Number(url.searchParams.get('offset') || 0);
      if (limit) rows = rows.slice(offset, offset + Number(limit));
      const status = req.method === 'POST' ? 201 : 200;
      if (req.method !== 'GET' && !String(req.headers.prefer).includes('return=representation')) return send(status);
      if (single) return rows.length === 1 ? send(status, rows[0]) : send(406, { code: 'PGRST116', details: 'Results contain 0 rows', message: 'no single row' });
      return send(status, rows, { 'content-range': `${rows.length ? `0-${rows.length - 1}` : '*'}/${total}` });
    } catch (error) {
      (control.errors ||= []).push(`${req.method} ${table}: ${error.message}`);
      return send(error.code === '23505' ? 409 : 400, { code: error.code, message: error.message });
    }
  });
  await new Promise((ok, no) => server.once('error', no).listen(port, '127.0.0.1', ok));
  control.stop = async () => { server.closeAllConnections(); server.close(); await db.close(); };
  return control;
}
