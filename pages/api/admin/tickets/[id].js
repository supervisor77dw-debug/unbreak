/**
 * ADMIN API: one ticket. GET with notes, PATCH status and priority.
 * Requires: ADMIN, STAFF or SUPPORT
 */
import prisma from '../../../../lib/prisma';
import { requireRole } from '../../../../lib/auth-helpers';
import { ADMIN_AREA_ROLES } from '../../../../lib/admin-roles';
import { TICKET_PRIORITIES, TICKET_STATUSES, isOneOf } from '../../../../lib/tickets';

export default async function handler(req, res) {
  const user = await requireRole(req, res, ADMIN_AREA_ROLES);
  if (!user) return;
  const id = String(req.query.id);

  try {
    if (req.method === 'GET') {
      const ticket = await prisma.ticket.findUnique({
        where: { id },
        include: {
          customer: { select: { email: true, name: true } },
          messages: { orderBy: { createdAt: 'asc' }, include: { author: { select: { name: true, email: true } } } },
        },
      });
      if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
      const { messages, ...rest } = ticket;
      return res.status(200).json({ ticket: rest, messages });
    }

    if (req.method === 'PATCH') {
      const { status, priority } = req.body || {};
      const data = {};
      if (status !== undefined) {
        if (!isOneOf(status, TICKET_STATUSES)) return res.status(400).json({ error: 'Invalid status' });
        data.status = status;
      }
      if (priority !== undefined) {
        if (!isOneOf(priority, TICKET_PRIORITIES)) return res.status(400).json({ error: 'Invalid priority' });
        data.priority = priority;
      }
      if (!Object.keys(data).length) return res.status(400).json({ error: 'No valid fields to update' });
      const { count } = await prisma.ticket.updateMany({ where: { id }, data: { ...data, updatedAt: new Date() } });
      if (!count) return res.status(404).json({ error: 'Ticket not found' });
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('❌ [TICKET API]', error.code || error.name);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
