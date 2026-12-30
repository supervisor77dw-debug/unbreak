// The admin's switch for the customer's order confirmation, stored in shop_settings. No row and no
// table mean "on", which is how the shop behaves today. It does not touch the internal
// "new order" mail. EMAILS_ENABLED is not read here: old server settings change nothing.
export const SETTING_KEY = 'order_confirmation_email';
export const HELD_MARK = 'confirmation_held';
const MISSING_TABLE = ['42P01', 'PGRST205'];

export async function readConfirmationSetting(db) {
  try {
    const { data, error } = await db.from('shop_settings').select('value, updated_at').eq('key', SETTING_KEY).maybeSingle();
    if (error) return MISSING_TABLE.includes(error.code) ? { state: 'on', available: false } : { state: 'unknown', available: false };
    return { state: data?.value?.enabled === false ? 'off' : 'on', available: true, updatedAt: data?.updated_at || null };
  } catch {
    return { state: 'unknown', available: false };
  }
}

// 'send', 'hold' or 'retry' (the switch cannot be read: send nothing now, let Stripe try again).
// Once held, an order stays held: switching on again never sends for it.
export function confirmationDecision(setting, order) {
  if (order.customer_email_sent_at) return 'send'; // already claimed, the claim skips it
  if (String(order.email_last_error || '').startsWith(HELD_MARK)) return 'hold';
  if (setting.state === 'off') return 'hold';
  return setting.state === 'unknown' ? 'retry' : 'send';
}
