// Shipping costs from the shipping_rates table, used by every checkout of the shop.
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

// ============================================
// SHIPPING SSOT: Fetch from DB (shipping_rates table)
// ============================================
let shippingRatesCache = null;
let shippingRatesCacheTime = 0;
const SHIPPING_CACHE_TTL = 60000; // 1 minute

async function getShippingRatesFromDB() {
  // Return cached if fresh
  if (shippingRatesCache && Date.now() - shippingRatesCacheTime < SHIPPING_CACHE_TTL) {
    return shippingRatesCache;
  }

  try {
    const { data, error } = await supabase
      .from('shipping_rates')
      .select('country_code, price_net, active')
      .eq('active', true);

    if (error) throw error;

    // Build lookup map
    const rates = {};
    data.forEach(row => {
      rates[row.country_code] = row.price_net;
    });

    // Ensure defaults exist
    if (!rates.DEFAULT && rates.INT) rates.DEFAULT = rates.INT;
    if (!rates.DEFAULT) rates.DEFAULT = 990; // Ultimate fallback

    shippingRatesCache = rates;
    shippingRatesCacheTime = Date.now();

    console.log('[SHIPPING SSOT] Loaded rates from DB:', rates);
    return rates;
  } catch (err) {
    console.error('[SHIPPING SSOT] DB error, using fallback:', err.message);
    // Fallback if DB fails
    return {
      DE: 490,
      EU: 1290,
      INT: 2490,
      DEFAULT: 990,
    };
  }
}

// Shipping calculation (SSOT: from shipping_rates table)
export async function calculateShipping(country = 'DE') {
  const rates = await getShippingRatesFromDB();
  
  // Direct match
  if (rates[country]) return rates[country];
  
  // EU mapping (common European countries)
  const EU_COUNTRIES = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'GR', 
                        'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 
                        'PT', 'RO', 'SE', 'SI', 'SK', 'ES'];
  if (EU_COUNTRIES.includes(country) && rates.EU) return rates.EU;
  
  // International fallback
  return rates.INT || rates.DEFAULT;
}
