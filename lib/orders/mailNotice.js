// What the success page may say about the confirmation mail, from the order lookup alone.
// customer_email_sent_at (email_sent) is set before the send is tried, so it proves nothing on its
// own. email_status "sent" is written after the provider accepted; that is not proof of delivery.
export const orderSaved = order => Boolean(order?.order_id || order?.order_number);

export function mailState(order) {
  if (!orderSaved(order)) return 'unknown';
  if (order.email_status === 'sent' && order.email_sent === true) return 'confirmed';
  if (order.email_status === 'pending') return 'pending';
  return 'unknown';
}
