/**
 * ADMIN API: Tickets (tables admin_tickets, admin_customers)
 *
 * GET  list with search, status and priority filter
 * POST record a customer request by hand. Sends no mail.
 *
 * Requires: ADMIN, STAFF or SUPPORT
 */
import prisma from '../../../lib/prisma';
import { requireRole } from '../../../lib/auth-helpers';
import { ADMIN_AREA_ROLES } from '../../../lib/admin-roles';
import { TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TYPES, cleanText, isOneOf } from '../../../lib/tickets';

export default async function handler(req, res) {
  const user = await requireRole(req, res, ADMIN_AREA_ROLES);
  if (!user) return;

  try {
    if (req.method === 'GET') return await list(req, res);
    if (req.method === 'POST') return await create(req, res);
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('❌ [TICKETS API]', error.code || error.name);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

async function list(req, res) {
  const { status, priority } = req.query;
  if (status && !isOneOf(status, TICKET_STATUSES)) return res.status(400).json({ error: 'Invalid status' });
  if (priority && !isOneOf(priority, TICKET_PRIORITIES)) return res.status(400).json({ error: 'Invalid priority' });
  const search = cleanText(req.query.search, 200);
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));

  const where = {};
  if (status) where.status = status;
  if (priority) where.priority = priority;
  if (search) {
    const contains = { contains: search, mode: 'insensitive' };
    where.OR = [{ subject: contains }, { customer: { email: contains } }, { customer: { name: contains } }];
  }

  const total = await prisma.ticket.count({ where });
  const tickets = await prisma.ticket.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
    include: { customer: { select: { email: true, name: true } } },
  });
  return res.status(200).json({ tickets, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
}

async function create(req, res) {
  const body = req.body || {};
  const email = cleanText(body.customer_email, 254)?.toLowerCase();
  const name = cleanText(body.customer_name, 200);
  const subject = cleanText(body.subject, 200);
  const message = cleanText(body.message, 10000);
  const type = body.type ?? 'QUESTION';
  const priority = body.priority ?? 'NORMAL';

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Bitte eine gültige E-Mail-Adresse angeben' });
  }
  if (!subject || !message) {
    return res.status(400).json({ error: 'Betreff (bis 200 Zeichen) und Anliegen (bis 10000 Zeichen) sind nötig' });
  }
  if (!isOneOf(type, TICKET_TYPES) || !isOneOf(priority, TICKET_PRIORITIES)) {
    return res.status(400).json({ error: 'Invalid type or priority' });
  }

  // update: {} leaves an existing customer record untouched
  const customer = await prisma.customer.upsert({ where: { email }, update: {}, create: { email, name } });
  const ticket = await prisma.ticket.create({
    data: { customerId: customer.id, subject, message, type, priority },
    select: { id: true },
  });
  return res.status(201).json({ ticket });
}
