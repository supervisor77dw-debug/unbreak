/**
 * The switch for the customer's order confirmation mail. ADMIN only, like catalogue prices.
 */
import { createClient } from '@supabase/supabase-js';
import { requireRole } from '../../../../lib/auth-helpers';
import { readConfirmationSetting, settingValue, SETTING_KEY } from '../../../../lib/email/confirmationSetting.js';

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

export default async function handler(req, res) {
  const user = await requireRole(req, res, ['ADMIN']);
  if (!user) return;

  if (req.method === 'PUT') {
    const { enabled } = req.body || {};
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'enabled muss true oder false sein' });
    const { error } = await supabase.from('shop_settings').upsert(
      { key: SETTING_KEY, value: settingValue(enabled), updated_by: String(user.id || ''), updated_at: new Date().toISOString() },
      { onConflict: 'key' },
    );
    if (error) return res.status(503).json({ error: 'Der Schalter konnte nicht gespeichert werden. Ist er schon eingerichtet?' });
  } else if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const setting = await readConfirmationSetting(supabase);
  return res.status(200).json(setting);
}
