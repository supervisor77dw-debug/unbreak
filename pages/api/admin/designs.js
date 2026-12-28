import { createClient } from '@supabase/supabase-js';
import { requireRole } from '../../../lib/auth-helpers';
import { ADMIN_AREA_ROLES } from '../../../lib/admin-roles';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

export default async function handler(req, res) {
  // Same sign-in as the rest of /admin (NextAuth session)
  if (!(await requireRole(req, res, ADMIN_AREA_ROLES))) return;

  if (req.method === 'GET') {
    try {
      const { search, page = 1, limit = 100 } = req.query;
      const offset = (parseInt(page) - 1) * parseInt(limit);

      let query = supabase
        .from('saved_designs')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(offset, offset + parseInt(limit) - 1);

      if (search) {
        query = query.or(`design_code.ilike.%${search}%,customer_email.ilike.%${search}%`);
      }

      const { data: designs, error, count } = await query;

      if (error) throw error;

      return res.status(200).json({
        designs,
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total: count,
          totalPages: Math.ceil(count / parseInt(limit)),
          hasMore: offset + designs.length < count
        }
      });
    } catch (error) {
      console.error('Error fetching designs:', error);
      return res.status(500).json({ error: error.message });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
