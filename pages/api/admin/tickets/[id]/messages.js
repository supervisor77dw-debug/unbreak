/**
 * ADMIN API: add an internal note to a ticket. Sends no mail.
 * Requires: ADMIN, STAFF or SUPPORT
 */
import prisma from '../../../../../lib/prisma';
import { requireRole } from '../../../../../lib/auth-helpers';
import { ADMIN_AREA_ROLES } from '../../../../../lib/admin-roles';
import { cleanText } from '../../../../../lib/tickets';

export default async function handler(req, res) {
  const user = await requireRole(req, res, ADMIN_AREA_ROLES);
  if (!user) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const ticketId = String(req.query.id);
  const body = cleanText(req.body?.message, 10000);
  if (!body) return res.status(400).json({ error: 'Message is required' });

  try {
    const { count } = await prisma.ticket.updateMany({ where: { id: ticketId }, data: { updatedAt: new Date() } });
    if (!count) return res.status(404).json({ error: 'Ticket not found' });
    await prisma.ticketMessage.create({ data: { ticketId, authorUserId: user.id, body } });
    return res.status(201).json({ success: true });
  } catch (error) {
    console.error('❌ [TICKET MESSAGE API]', error.code || error.name);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
