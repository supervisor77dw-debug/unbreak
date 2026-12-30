// Preload for the built app: Stripe and Resend are replaced, and only 127.0.0.1 is reachable.
// Every Stripe session and mail is appended to PROVIDER_LOG as one JSON line.
const net = require('node:net'), Module = require('node:module'), fs = require('node:fs'), path = require('node:path');
const { pathToFileURL } = require('node:url');
const note = entry => process.env.PROVIDER_LOG && fs.appendFileSync(process.env.PROVIDER_LOG, JSON.stringify(entry) + '\n');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  let o = a[0]; if (Array.isArray(o)) o = o[0];
  const host = typeof o === 'object' ? (o.path ? 'pipe' : o.host || 'localhost') : (typeof a[1] === 'string' ? a[1] : typeof o === 'string' ? 'pipe' : 'localhost');
  if (!['pipe', 'localhost', '127.0.0.1', '::1', '0.0.0.0', '::'].includes(host)) { note({ kind: 'blocked', host }); process.nextTick(() => this.destroy(new Error('blocked'))); return this; }
  return connect.apply(this, a);
};
const sessions = new Map();
const api = {
  checkout: { sessions: {
    create: async data => {
      const id = `cs_test_${sessions.size + 1}_${Date.now()}`;
      sessions.set(id, data);
      note({ kind: 'session', id, data });
      return { id, url: `${process.env.NEXTAUTH_URL || 'http://localhost:3950'}/success?session_id=${id}`, payment_intent: null,
        amount_total: data.line_items.reduce((sum, l) => sum + l.price_data.unit_amount * l.quantity, 0) };
    },
    listLineItems: async id => ({ data: (sessions.get(id)?.line_items || []).map((l, i) => ({
      description: l.price_data.product_data.name, quantity: l.quantity, amount_total: l.price_data.unit_amount * l.quantity,
      price: { id: 'price_' + i, unit_amount: l.price_data.unit_amount, product: { metadata: l.price_data.product_data.metadata || {} } } })) }),
    retrieve: async id => ({ id, metadata: sessions.get(id)?.metadata, payment_status: sessions.get(id)?.customer_email?.startsWith('unpaid') ? 'unpaid' : 'paid', payment_intent: 'pi_' + id,
      customer_details: { email: 'kunde@example.invalid', name: 'Erika Beispiel' } }),
    expire: async id => { note({ kind: 'expired', id }); return { id }; },
  } },
  customers: { retrieve: async () => ({}), update: async () => ({}), list: async () => ({ data: [] }) },
  webhooks: { constructEvent: (body, signature) => { if (signature !== 'test-signature') throw new Error('bad signature'); return JSON.parse(body.toString()); } },
};
const Stripe = function () { return api; };
Stripe.default = Stripe;
const Resend = class { constructor() { this.emails = { send: async mail => { note({ kind: 'mail', to: mail.to, subject: mail.subject, html: mail.html }); return { data: { id: 'mail' } }; } }; } };
// registerHooks covers require() and import alike; the app uses both.
globalThis.fakeStripe = Stripe;
globalThis.fakeResend = Resend;
const stubs = { stripe: 'fake-stripe.cjs', resend: 'fake-resend.cjs' };
Module.registerHooks({ resolve: (specifier, context, next) => (stubs[specifier]
  ? { url: pathToFileURL(path.join(__dirname, stubs[specifier])).href, format: 'commonjs', shortCircuit: true }
  : next(specifier, context)) });

// a second server on the same build talks to its own fake database
if (process.env.SHOP_DB_PORT) {
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => real(typeof input === 'string' || input instanceof URL
    ? String(input).replace(':54329/', `:${process.env.SHOP_DB_PORT}/`) : input, init);
}
