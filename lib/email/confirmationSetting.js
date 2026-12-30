// The admin's switch for the customer's order confirmation. It is kept in a private Storage bucket, so
// no database change is needed: every save adds one empty-handed file whose name carries the time and
// "on" or "off"; the newest name counts (a listing is never served from a cache). Nothing saved means
// "on", which is how the shop behaves today. It does not touch the internal "new order" mail.
// EMAILS_ENABLED is not read here: old server settings change nothing.
//
// Holding back must not depend on a note on the order, because that write can be lost. The switch
// therefore remembers until when it was last off (offUntil), written in the same row as "on" itself.
// Every order created before that moment is never confirmed automatically.
export const BUCKET = 'shop-settings';
const FOLDER = 'order-confirmation';
const NAME = /^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d\.\d{3}Z)_(on|off)$/;
export const HELD_MARK = 'confirmation_held';
export const ACCEPTED_MARK = 'confirmation_accepted';
const CLOCK_MARGIN_MS = 5 * 60 * 1000; // the database stamps the order, the server stamps the switch

// asked only when a listing fails: has the bucket never been created? Independent of how that is worded.
async function neverCreated(db) {
  const { data, error } = await db.storage.listBuckets();
  return !error && !data.some(bucket => bucket.name === BUCKET);
}

export async function readConfirmationSetting(db) {
  const unused = { state: 'on', available: true, updatedAt: null };
  try {
    const { data, error } = await db.storage.from(BUCKET).list(FOLDER, { limit: 1, sortBy: { column: 'name', order: 'desc' } });
    if (error) return (await neverCreated(db)) ? unused : { state: 'unknown', available: false };
    if (!data.length) return unused;
    // a file the admin page did not write says nothing reliable
    const [, hour, minute, rest, word] = NAME.exec(data[0].name) || [];
    const at = Date.parse(`${hour}:${minute}:${rest}`);
    if (!Number.isFinite(at)) return { state: 'unknown', available: true, updatedAt: null };
    const found = { available: true, updatedAt: new Date(at).toISOString() };
    return word === 'off' ? { ...found, state: 'off' } : { ...found, state: 'on', offUntil: at };
  } catch {
    return { state: 'unknown', available: false };
  }
}

// true when saved. The bucket is created, private, by the first save.
export async function saveConfirmationSetting(db, enabled, by, now = new Date()) {
  const path = `${FOLDER}/${now.toISOString().replaceAll(':', '-')}_${enabled ? 'on' : 'off'}`;
  const write = () => db.storage.from(BUCKET).upload(path, JSON.stringify({ by }), { contentType: 'application/json' });
  let { error } = await write();
  if (error) {
    await db.storage.createBucket(BUCKET, { public: false }); // fails harmlessly when it already exists
    ({ error } = await write());
  }
  return !error;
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
