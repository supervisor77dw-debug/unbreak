// Text of a catalogue entry as it appears on the payment page, the order, the mail and the admin view.
export const contentsText = items => (items || []).map(i => `${i.qty}× ${i.sku}`).join(', ');
export const configText = config => Object.entries(config || {})
  .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`).join(', ');

export function describeEntry(kind, entry, language) {
  const title = (language === 'en' && entry.title_en) || entry.title_de;
  if (kind === 'bundle') {
    return { name: `Set: ${title} (${contentsText(entry.items_json)})`, sku: `SET-${entry.id.substring(0, 8)}`, contents: entry.items_json };
  }
  const settings = configText(entry.config_json);
  return { name: `${title} (${entry.product_sku}${settings && `; ${settings}`})`, sku: entry.product_sku, config: entry.config_json };
}
