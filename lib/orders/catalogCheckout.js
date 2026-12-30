/**
 * Checkout of a catalogue entry (bundle or preset).
 * The order goes into simple_orders like a normal shop order: draft number first, the payment
 * webhook turns it into a paid UO- order that the order administration shows.
 * The client sends only the id; article, contents and price come from the database.
 */
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { stripe, guardCheckoutSession } from '../stripe-config.js';
import { generatePublicId } from '../utils/orderNumber.js';
import { calculateShipping } from './shipping.js';
import { describeEntry } from './catalogLabel.js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

const SHOP_URL = 'https://unbreak-one.com';
const COUNTRIES = ['DE', 'AT', 'CH', 'NL', 'BE', 'LU', 'FR', 'IT', 'ES', 'PT'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Stripe's smallest card payment in EUR
const MINIMUM_CENTS = 50;

async function activeEntry(kind, id) {
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  const { data } = await supabase.from(kind + 's').select('*').eq('id', id).eq('active', true).maybeSingle();
  if (!data || kind !== 'preset') return data;
  const { data: product } = await supabase.from('products').select('sku, active').eq('sku', data.product_sku).maybeSingle();
  return product && product.active !== false ? data : null;
}

async function signedInUser(req) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  const { data, error } = await supabase.auth.getUser(header.slice(7));
  return error ? null : data.user;
}

export async function catalogCheckout(req, res, kind) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (process.env.CHECKOUT_ENABLED === 'false') return res.status(503).json({ error: 'Checkout temporarily unavailable' });

  try {
    const entry = await activeEntry(kind, req.body?.[kind + '_id']);
    if (!entry) return res.status(404).json({ error: kind === 'bundle' ? 'Bundle not found or inactive' : 'Preset not found or inactive' });
    if (!Number.isInteger(entry.price_cents) || entry.price_cents < MINIMUM_CENTS || (entry.currency || 'EUR') !== 'EUR') {
      return res.status(409).json({ error: 'This offer cannot be ordered' });
    }

    const user = await signedInUser(req);
    const email = user?.email || (typeof req.body.email === 'string' ? req.body.email : null);
    const language = req.body.language === 'en' ? 'en' : 'de';
    const shippingCents = await calculateShipping('DE');
    const totalCents = entry.price_cents + shippingCents;

    const orderId = randomUUID();
    const publicId = generatePublicId(orderId);
    const { name, sku, config, contents } = describeEntry(kind, entry, language);
    const item = {
      sku, name, quantity: 1, price_cents: entry.price_cents, unit_price_cents: entry.price_cents,
      line_total_cents: entry.price_cents, [kind + '_id']: entry.id,
      ...(config && { config }), ...(contents && { contents }),
    };
    const traceId = randomUUID();
    const snapshot = {
      snapshot_id: randomUUID(), trace_id: traceId, pricing_source: 'catalog', calculated_at: new Date().toISOString(),
      items: [item], subtotal_cents: entry.price_cents, shipping_cents: shippingCents, shipping_country: 'DE',
      tax_cents: 0, grand_total_cents: totalCents, currency: 'EUR',
    };

    const { error: orderError } = await supabase.from('simple_orders').insert({
      id: orderId,
      // DRAFT- marks an unpaid checkout; the webhook assigns the UO- number
      order_number: `DRAFT-${orderId.substring(0, 8)}`,
      public_id: publicId,
      customer_user_id: user?.id || null,
      customer_email: email,
      items: [item],
      total_amount_cents: totalCents,
      currency: 'EUR',
      status: 'pending',
      order_type: kind,
      price_breakdown_json: snapshot,
      trace_id: traceId,
      snapshot_id: snapshot.snapshot_id,
      metadata: { pricing_snapshot: snapshot, source: 'catalog_checkout', [kind + '_id']: entry.id },
      product_sku: sku,
      quantity: 1,
    }).select().single();
    if (orderError) throw orderError;

    const line = (label, amount, metadata) => ({
      price_data: { currency: 'eur', unit_amount: amount, product_data: { name: label.slice(0, 250), ...(metadata && { metadata }) } },
      quantity: 1,
    });
    const session = await stripe.checkout.sessions.create(guardCheckoutSession({
      payment_method_types: ['card', 'paypal'],
      locale: language,
      mode: 'payment',
      line_items: [line(name, entry.price_cents, { sku }), line(language === 'en' ? 'Shipping' : 'Versand', shippingCents)],
      success_url: `${SHOP_URL}/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SHOP_URL}/shop`,
      shipping_address_collection: { allowed_countries: COUNTRIES },
      phone_number_collection: { enabled: true },
      customer_creation: 'always',
      customer_email: email || undefined,
      metadata: { order_id: orderId, public_id: publicId, type: kind, [kind + '_id']: entry.id, source: 'catalog_checkout', user_id: user?.id || 'guest', trace_id: traceId },
    }));

    const { error: linkError } = await supabase.from('simple_orders')
      .update({ stripe_session_id: session.id, updated_at: new Date().toISOString() })
      .eq('id', orderId);
    // without this link the webhook cannot find the order, so nobody may pay into this session
    if (linkError) {
      await stripe.checkout.sessions.expire(session.id).catch(() => {});
      throw linkError;
    }

    return res.status(200).json({ url: session.url, order_id: orderId, session_id: session.id });
  } catch (error) {
    console.error(`${kind} checkout error:`, error?.message);
    return res.status(500).json({ error: 'Checkout failed' });
  }
}
