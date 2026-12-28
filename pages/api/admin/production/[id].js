import { createClient } from '@supabase/supabase-js';
import { requireRole } from '../../../../lib/auth-helpers';
import { ADMIN_AREA_ROLES } from '../../../../lib/admin-roles';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const VALID_STATUSES = ['pending', 'in_production', 'quality_check', 'completed', 'on_hold', 'cancelled'];

export default async function handler(req, res) {
  // Same sign-in as the rest of /admin (NextAuth session); SUPPORT may only read
  if (!(await requireRole(req, res, ['ADMIN', 'STAFF']))) return;

  const { id } = req.query;

  if (req.method === 'PATCH') {
    try {
      const { production_status } = req.body;

      if (production_status && !VALID_STATUSES.includes(production_status)) {
        return res.status(400).json({ error: 'Invalid production status' });
      }

      const updates = { updated_at: new Date().toISOString() };
      if (production_status) updates.production_status = production_status;

      const { data, error } = await supabase
        .from('production_queue')
        .update(updates)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      return res.status(200).json({ item: data });
    } catch (error) {
      console.error('Error updating production item:', error);
      return res.status(500).json({ error: error.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
