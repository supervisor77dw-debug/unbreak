/**
 * The switch for the customer's order confirmation mail. ADMIN only, like catalogue prices.
 */
import { createClient } from '@supabase/supabase-js';
import { requireRole } from '../../../../lib/auth-helpers';
import { readConfirmationSetting, saveConfirmationSetting } from '../../../../lib/email/confirmationSetting.js';

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export default async function handler(req, res) {
  const user = await requireRole(req, res, ['ADMIN']);
  if (!user) return;

  if (req.method === 'PUT') {
    const { enabled } = req.body || {};
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled muss true oder false sein' });
    const saved = await saveConfirmationSetting(supabase, enabled, String(user.id || '')).catch(() => false);
    if (!saved) return res.status(503).json({ error: 'Der Schalter konnte nicht gespeichert werden.' });
  } else if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const setting = await readConfirmationSetting(supabase);
  return res.status(200).json({ ...setting, rollback: await openForRollback() });
}

// Read only. Paid orders for which the previous code would still send a confirmation if Stripe
// delivered their event again. null: cannot be told, so no clearance for a rollback.
async function openForRollback() {
  const { data, error } = await supabase.from('simple_orders')
    .select('order_number, email_status, paid_at').is('customer_email_sent_at', null);
  if (error) return null;
  const open = data.filter(order => order.paid_at && order.email_status !== 'sent');
  return { count: open.length, complete: data.length < 1000, orders: open.slice(0, 50).map(order => order.order_number) };
}
