// CommonJS because lib/stripe-config.js loads Stripe with require().
// Records the checkout sessions the handler asks for.
class Stripe {
  constructor() {
    this.accounts = { retrieve: async () => ({ id: 'acct_fake', country: 'DE' }) };
    this.checkout = {
      sessions: {
        create: async params => {
          globalThis.__stripeSessions.push(params);
          return { id: 'cs_test_fake', url: 'https://checkout.example/cs_test_fake', livemode: false };
        },
      },
    };
  }
}

module.exports = Stripe;
module.exports.default = Stripe;
