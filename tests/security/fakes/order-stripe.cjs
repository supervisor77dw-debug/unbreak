class Stripe {
  constructor() {
    this.checkout = { sessions: { retrieve: async () => ({
      payment_status: 'paid', payment_intent: 'pi_test', metadata: {},
      customer_details: { email: 'erika@example.test', name: 'Erika Beispiel' },
    }) } };
  }
}
module.exports = Stripe;
module.exports.default = Stripe;
