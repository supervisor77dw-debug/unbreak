// What the success page may say about the confirmation mail, from the order lookup alone.
// customer_email_sent_at (email_sent) is set before the send is tried, so it proves nothing on its
// own. email_status "sent" is written after the provider accepted; that is not proof of delivery.
export const orderSaved = order => Boolean(order?.order_id || order?.order_number);

// What staff see on the order: the stored state of the customer's confirmation
export function confirmationLabel(order) {
  if (order.emailStatus === 'sent' && order.customerEmailSentAt) return 'an den Versand übergeben (Zustellung nicht geprüft)';
  if (order.emailStatus === 'disabled' && !order.customerEmailSentAt) return 'zurückgehalten, nicht versendet';
  if (order.emailStatus === 'pending' && !order.customerEmailSentAt) return 'noch nicht versendet';
  return 'unbekannt, bitte manuell klären';
}

export const needsCheck = order => confirmationLabel(order).startsWith('unbekannt');

export function mailState(order) {
  if (!orderSaved(order)) return 'unknown';
  if (order.email_status === 'sent' && order.email_sent === true) return 'confirmed';
  // a send time without proof means a try is under way or its end got lost
  if (order.email_status === 'pending' && !order.email_sent) return 'pending';
  return 'unknown';
}
