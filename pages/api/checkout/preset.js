import { catalogCheckout } from '../../../lib/orders/catalogCheckout.js';

export default function handler(req, res) {
  return catalogCheckout(req, res, 'preset');
}
