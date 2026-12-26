// One artificial order, shared by the fake database and the fake Stripe client.
const order = {
  id: '33333333-3333-4333-8333-333333333333', order_number: 'UO-TEST', stripe_session_id: 'cs_test_artificial',
  status: 'pending', total_amount_cents: 5990, currency: 'EUR',
  customer_email: 'erika@example.test', customer_name: 'Erika Beispiel', created_at: '2026-01-01T00:00:00Z',
};
exports.createClient = () => ({
  from() {
    const filters = [];
    const q = {
      select: () => q,
      update: () => ({ eq: async () => ({ error: null }) }),
      eq: (c, v) => (filters.push([c, v]), q),
      single: async () => (filters.every(([c, v]) => order[c] === v)
        ? { data: { ...order }, error: null }
        : { data: null, error: { code: 'PGRST116' } }),
    };
    return q;
  },
});
