// Values of the enums TicketType, TicketStatus and TicketPriority in prisma/schema.prisma.
// Shared by the ticket APIs and pages.
export const TICKET_TYPES = { QUESTION: 'Frage', COMPLAINT: 'Reklamation', RETURN: 'Rücksendung', OTHER: 'Sonstiges' };
export const TICKET_STATUSES = {
  OPEN: 'Offen', IN_PROGRESS: 'In Bearbeitung', WAITING_CUSTOMER: 'Wartet auf Kunde',
  RESOLVED: 'Gelöst', CLOSED: 'Geschlossen',
};
export const TICKET_PRIORITIES = { LOW: 'Niedrig', NORMAL: 'Normal', HIGH: 'Hoch', URGENT: 'Dringend' };

/** Trimmed text, or null if it is not a string, empty or too long. */
export function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && text.length <= max ? text : null;
}

export const isOneOf = (value, map) => typeof value === 'string' && Object.hasOwn(map, value);
