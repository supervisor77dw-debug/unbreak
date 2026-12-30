// Stripe, Resend, sign-in and database drivers for confirmation-switch.test.mjs. Nothing leaves the process.
globalThis.__mails ||= [];
class Stripe {
  constructor() {
    this.accounts = { retrieve: async () => ({ id: 'acct_fake', country: 'DE' }) };
    this.webhooks = { constructEvent: (body, signature) => { if (signature !== 'test-signature') throw new Error('bad signature'); return JSON.parse(body.toString()); } };
    this.checkout = { sessions: {
      retrieve: async id => ({ id, metadata: {}, payment_status: 'paid', payment_intent: 'pi_fake', amount_total: 1990, currency: 'eur',
        customer_details: { email: 'kunde@example.invalid', name: 'Erika Beispiel' } }),
      listLineItems: async () => ({ data: [] }),
    } };
    this.customers = { retrieve: async () => ({}), update: async () => ({}), list: async () => ({ data: [] }) };
  }
}
class Resend {
  constructor() { this.emails = { send: async mail => {
    if ([mail.to].flat().includes(globalThis.__rejectTo)) return { error: { name: 'validation_error', message: 'synthetic rejection' } };
    globalThis.__mails.push(mail);
    // accepted, but the answer gets lost: as an error object (what resend 6.6 does) or as a throw
    if ([mail.to].flat().includes(globalThis.__loseTo)) return { data: null, error: { name: 'application_error', message: 'Unable to fetch data' } };
    if ([mail.to].flat().includes(globalThis.__throwTo)) throw new Error('synthetic timeout'); return { data: { id: 'mail_fake' } }; } }; }
}
const NextAuth = () => () => {};
module.exports = Stripe;
Object.assign(module.exports, { default: Stripe, Resend, PrismaClient: class {}, PrismaPg: class {}, Pool: class {},
  NextAuth, getServerSession: async () => globalThis.__session || null });
