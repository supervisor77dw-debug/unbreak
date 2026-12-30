// The admin's switch for the customer's order confirmation, stored in shop_settings. No row and no
// table mean "on", which is how the shop behaves today. It does not touch the internal
// "new order" mail. EMAILS_ENABLED is not read here: old server settings change nothing.
//
// Holding back must not depend on a note on the order, because that write can be lost. The switch
// therefore remembers until when it was last off (offUntil), written in the same row as "on" itself.
// Every order created before that moment is never confirmed automatically.
export const SETTING_KEY = 'order_confirmation_email';
export const HELD_MARK = 'confirmation_held';
export const ACCEPTED_MARK = 'confirmation_accepted';
const CLOCK_MARGIN_MS = 5 * 60 * 1000; // the database stamps the order, the server stamps the switch
const MISSING_TABLE = ['42P01', 'PGRST205'];

export const settingValue = (enabled, now = new Date()) => (enabled ? { enabled: true, offUntil: now.toISOString() } : { enabled: false });

export async function readConfirmationSetting(db) {
  try {
    const { data, error } = await db.from('shop_settings').select('value, updated_at').eq('key', SETTING_KEY).maybeSingle();
    if (error) return MISSING_TABLE.includes(error.code) ? { state: 'on', available: false } : { state: 'unknown', available: false };
    const found = { available: true, updatedAt: data?.updated_at || null };
    if (!data) return { ...found, state: 'on' };
    if (data.value?.enabled === false) return { ...found, state: 'off' };
    // a row the admin page did not write says nothing reliable
    const offUntil = Date.parse(data.value?.offUntil);
    return data.value?.enabled === true && Number.isFinite(offUntil) ? { ...found, state: 'on', offUntil } : { ...found, state: 'unknown' };
  } catch {
    return { state: 'unknown', available: false };
  }
}

// 'send', 'hold' or 'retry' (the switch cannot be read: send nothing now, let Stripe try again).
export function confirmationDecision(setting, order) {
  if (order.customer_email_sent_at) return 'send'; // already claimed, the claim skips it
  if (String(order.email_last_error || '').startsWith(HELD_MARK)) return 'hold';
  if (setting.state === 'off') return 'hold';
  if (setting.state === 'unknown') return 'retry';
  // the switch was off at some time since this order exists (or the order has no date): a person decides
  if (setting.offUntil !== undefined && !(Date.parse(order.created_at) > setting.offUntil + CLOCK_MARGIN_MS)) return 'hold';
  return 'send';
}
