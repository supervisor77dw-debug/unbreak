// Run through tests/security/tickets.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { encode } from 'next-auth/jwt';

for (const level of ['log', 'info', 'warn', 'error']) console[level] = () => {};
const PORT = 5457;
Object.assign(process.env, {
  SUPABASE_URL: 'https://example.supabase.co', NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'test-only', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-only',
  NEXTAUTH_SECRET: 'test-only-secret',
  DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres?sslmode=disable`,
});

const require = createRequire(join(process.env.TICKET_BUILD, 'x.cjs'));
let db, server, handlers;
before(async () => {
  db = await PGlite.create();
  await db.exec(readFileSync('tests/security/fixtures/admin-schema.sql', 'utf8'));
  server = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1' });
  await server.start();
  handlers = Object.fromEntries(['list', 'detail', 'messages'].map(n => [n, require(`./${n}.cjs`).default]));
});
after(async () => { await server.stop(); await db.close(); });
beforeEach(async () => {
  await db.exec(`TRUNCATE admin_ticket_messages, admin_tickets, admin_customers, admin_users CASCADE;
    INSERT INTO admin_users (id, email, name, role, "updatedAt") VALUES ('u1', 'staff@example.org', 'Test Staff', 'STAFF', now());`);
});

async function call(name, method, { role = 'STAFF', query = {}, body } = {}) {
  const cookies = {};
  if (role) cookies['next-auth.session-token'] = await encode({
    token: { id: 'u1', email: 'staff@example.org', role }, secret: 'test-only-secret' });
  const res = {
    statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    setHeader() {}, getHeader() {},
    json(value) { this.body = value; return this; }, send() { return this; }, end() { return this; },
  };
  await handlers[name]({ method, headers: {}, cookies, query, body }, res);
  return res;
}
const input = { customer_email: 'Kunde@Example.org ', customer_name: 'Erika Beispiel', subject: 'Halter wackelt',
  message: 'Am Telefon gemeldet.', type: 'COMPLAINT', priority: 'HIGH' };
const count = async table => Number((await db.query(`SELECT count(*) FROM ${table}`)).rows[0].count);
const create = async (over = {}) => (await call('list', 'POST', { body: { ...input, ...over } })).body.ticket.id;

test('ADMIN, STAFF and SUPPORT may record and read', async () => {
  for (const role of ['ADMIN', 'STAFF', 'SUPPORT']) {
    assert.equal((await call('list', 'POST', { role, body: input })).statusCode, 201, role);
    assert.equal((await call('list', 'GET', { role })).statusCode, 200, role);
  }
});

test('no session or a foreign role gets nothing and writes nothing', async () => {
  const id = await create();
  for (const [role, status] of [[null, 401], ['user', 401]]) {
    assert.equal((await call('list', 'GET', { role })).statusCode, status);
    assert.equal((await call('list', 'POST', { role, body: input })).statusCode, status);
    assert.equal((await call('detail', 'GET', { role, query: { id } })).statusCode, status);
    assert.equal((await call('detail', 'PATCH', { role, query: { id }, body: { status: 'CLOSED' } })).statusCode, status);
    assert.equal((await call('messages', 'POST', { role, query: { id }, body: { message: 'x' } })).statusCode, status);
  }
  assert.equal(await count('admin_tickets'), 1);
  assert.equal(await count('admin_ticket_messages'), 0);
  assert.equal((await db.query('SELECT status FROM admin_tickets')).rows[0].status, 'OPEN');
});

test('a new request is stored and shown in list and detail', async () => {
  const id = await create();
  const list = (await call('list', 'GET')).body;
  assert.equal(list.pagination.total, 1);
  assert.equal(list.tickets[0].subject, 'Halter wackelt');
  assert.equal(list.tickets[0].status, 'OPEN');
  assert.equal(list.tickets[0].customer.email, 'kunde@example.org');
  const detail = (await call('detail', 'GET', { query: { id } })).body;
  assert.equal(detail.ticket.message, 'Am Telefon gemeldet.');
  assert.equal(detail.ticket.priority, 'HIGH');
  assert.deepEqual(detail.messages, []);
});

test('an existing customer is reused and not overwritten', async () => {
  await create();
  await create({ customer_name: 'Anderer Name', customer_email: 'kunde@example.org' });
  assert.equal(await count('admin_customers'), 1);
  assert.equal((await db.query('SELECT name FROM admin_customers')).rows[0].name, 'Erika Beispiel');
});

test('invalid input is refused without writing', async () => {
  for (const over of [{ customer_email: 'kein-at' }, { subject: '  ' }, { message: '' }, { type: 'SPAM' },
    { priority: 'medium' }, { subject: 'x'.repeat(201) }, { customer_email: ['a@b.de'] }]) {
    assert.equal((await call('list', 'POST', { body: { ...input, ...over } })).statusCode, 400, JSON.stringify(over).slice(0, 60));
  }
  assert.equal((await call('list', 'POST', {})).statusCode, 400);
  assert.equal(await count('admin_tickets'), 0);
  assert.equal(await count('admin_customers'), 0);
});

test('search and status filter narrow the list', async () => {
  const id = await create();
  await create({ subject: 'Frage zum Versand', customer_email: 'zwei@example.org' });
  await call('detail', 'PATCH', { query: { id }, body: { status: 'CLOSED' } });
  const total = async query => (await call('list', 'GET', { query })).body.pagination.total;
  assert.equal(await total({ search: 'versand' }), 1);
  assert.equal(await total({ search: 'zwei@' }), 1);
  assert.equal(await total({ status: 'CLOSED' }), 1);
  assert.equal(await total({ status: 'OPEN' }), 1);
  assert.equal((await call('list', 'GET', { query: { status: 'open' } })).statusCode, 400);
});

test('status and priority can be changed, nothing else', async () => {
  const id = await create();
  assert.equal((await call('detail', 'PATCH', { query: { id }, body: { status: 'IN_PROGRESS', priority: 'LOW', subject: 'neu' } })).statusCode, 200);
  const row = (await db.query('SELECT status, priority, subject FROM admin_tickets')).rows[0];
  assert.deepEqual(row, { status: 'IN_PROGRESS', priority: 'LOW', subject: 'Halter wackelt' });
  assert.equal((await call('detail', 'PATCH', { query: { id }, body: { status: 'DONE' } })).statusCode, 400);
  assert.equal((await call('detail', 'PATCH', { query: { id }, body: { subject: 'neu' } })).statusCode, 400);
  assert.equal((await call('detail', 'PATCH', { query: { id: 'fehlt' }, body: { status: 'CLOSED' } })).statusCode, 404);
});

test('notes are stored with their author', async () => {
  const id = await create();
  assert.equal((await call('messages', 'POST', { query: { id }, body: { message: ' Rückruf erledigt ' } })).statusCode, 201);
  const { messages } = (await call('detail', 'GET', { query: { id } })).body;
  assert.equal(messages.length, 1);
  assert.equal(messages[0].body, 'Rückruf erledigt');
  assert.equal(messages[0].author.name, 'Test Staff');
  assert.equal('passwordHash' in messages[0].author, false);
  assert.equal((await call('messages', 'POST', { query: { id }, body: { message: ' ' } })).statusCode, 400);
  assert.equal((await call('messages', 'POST', { query: { id: 'fehlt' }, body: { message: 'x' } })).statusCode, 404);
  assert.equal((await call('detail', 'GET', { query: { id: 'fehlt' } })).statusCode, 404);
});
