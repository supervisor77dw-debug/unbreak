import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import Link from 'next/link';
import AdminLayout from '../../../components/AdminLayout';
import { TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TYPES } from '../../../lib/tickets';

const field = { display: 'block', width: '100%', marginTop: 4, padding: 10, background: '#0f0f0f', color: '#fff', border: '1px solid #333', borderRadius: 4, fontFamily: 'inherit' };
const label = { color: '#aaa', fontSize: 13 };
const button = { padding: '10px 20px', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer' };
const cell = { padding: 14, textAlign: 'left', color: '#fff' };
const options = map => Object.entries(map).map(([value, text]) => <option key={value} value={value}>{text}</option>);
const EMPTY = { customer_email: '', customer_name: '', subject: '', message: '', type: 'QUESTION', priority: 'NORMAL' };

export default function TicketsPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [tickets, setTickets] = useState([]);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [filter, setFilter] = useState(null); // null until the query string is known
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (!router.isReady) return;
    const wanted = router.query.status;
    setFilter({ search: '', priority: '', page: 1, status: TICKET_STATUSES[wanted] ? wanted : '' });
  }, [router.isReady]);

  useEffect(() => {
    if (status !== 'authenticated' || !filter) return;
    let current = true; // ignore answers to an older filter
    setLoading(true);
    setLoadError(false);
    fetch(`/api/admin/tickets?${new URLSearchParams(filter)}`)
      .then(async response => {
        if (!response.ok) throw new Error(`Tickets API answered ${response.status}`);
        const data = await response.json();
        if (!current) return;
        setTickets(data.tickets);
        setTotalPages(data.pagination.totalPages);
      })
      .catch(() => current && setLoadError(true))
      .finally(() => current && setLoading(false));
    return () => { current = false; };
  }, [status, filter]);

  const save = async event => {
    event.preventDefault();
    setSaving(true);
    setSaveError('');
    try {
      const response = await fetch('/api/admin/tickets', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      router.push(`/admin/tickets/${data.ticket.id}`);
    } catch (error) {
      setSaveError(error.message || 'Speichern fehlgeschlagen');
      setSaving(false);
    }
  };

  if (status === 'loading') return <div style={{ padding: 40, color: '#fff' }}>Lädt …</div>;
  if (!session) { router.push('/admin/login'); return null; }

  const set = name => event => setForm({ ...form, [name]: event.target.value });
  const narrow = name => event => setFilter({ ...filter, [name]: event.target.value, page: 1 });

  return (
    <AdminLayout>
      <Head><title>Anfragen - UNBREAK ONE</title></Head>
      <div style={{ padding: 40, maxWidth: 1600, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 20 }}>
          <h1 style={{ color: '#fff', margin: 0 }}>Kundenanfragen</h1>
          {!form && <button type="button" style={button} onClick={() => setForm(EMPTY)}>Neue Anfrage</button>}
        </div>

        {form && (
          <form onSubmit={save} style={{ background: '#1a1a1a', padding: 20, borderRadius: 8, marginBottom: 30, display: 'grid', gap: 12 }}>
            <p style={{ color: '#888', margin: 0 }}>Von Hand erfassen. Es wird keine E-Mail versendet.</p>
            <label style={label}>E-Mail des Kunden<input type="email" required maxLength={254} value={form.customer_email} onChange={set('customer_email')} style={field} /></label>
            <label style={label}>Name (optional)<input maxLength={200} value={form.customer_name} onChange={set('customer_name')} style={field} /></label>
            <label style={label}>Betreff<input required maxLength={200} value={form.subject} onChange={set('subject')} style={field} /></label>
            <label style={label}>Anliegen<textarea required rows={5} maxLength={10000} value={form.message} onChange={set('message')} style={field} /></label>
            <label style={label}>Art<select aria-label="Art" value={form.type} onChange={set('type')} style={field}>{options(TICKET_TYPES)}</select></label>
            <label style={label}>Priorität<select aria-label="Priorität" value={form.priority} onChange={set('priority')} style={field}>{options(TICKET_PRIORITIES)}</select></label>
            {saveError && <p role="alert" style={{ color: '#f87171', margin: 0 }}>{saveError}</p>}
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="submit" disabled={saving} style={button}>{saving ? 'Speichert …' : 'Speichern'}</button>
              <button type="button" style={{ ...button, background: '#333' }} onClick={() => { setForm(null); setSaveError(''); }}>Abbrechen</button>
            </div>
          </form>
        )}

        {filter && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 20 }}>
            <input aria-label="Suchen" placeholder="Betreff, Name oder E-Mail" value={filter.search} onChange={narrow('search')} style={field} />
            <select aria-label="Status filtern" value={filter.status} onChange={narrow('status')} style={field}><option value="">Alle Status</option>{options(TICKET_STATUSES)}</select>
            <select aria-label="Priorität filtern" value={filter.priority} onChange={narrow('priority')} style={field}><option value="">Alle Prioritäten</option>{options(TICKET_PRIORITIES)}</select>
          </div>
        )}

        {loading ? <p style={{ color: '#888' }}>Lädt …</p> : loadError ? (
          <p role="alert" style={{ color: '#f87171' }}>Anfragen konnten nicht geladen werden.</p>
        ) : tickets.length === 0 ? (
          <p style={{ color: '#888', padding: 40, textAlign: 'center' }}>Keine Anfragen gefunden</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', background: '#1a1a1a' }}>
              <thead><tr>{['Betreff', 'Kunde', 'Art', 'Status', 'Priorität', 'Angelegt'].map(text => <th key={text} style={{ ...cell, color: '#888' }}>{text}</th>)}</tr></thead>
              <tbody>
                {tickets.map(ticket => (
                  <tr key={ticket.id} style={{ borderTop: '1px solid #333' }}>
                    <td style={cell}><Link href={`/admin/tickets/${ticket.id}`} style={{ color: '#3b82f6' }}>{ticket.subject}</Link></td>
                    <td style={cell}>{ticket.customer.name || ticket.customer.email}</td>
                    <td style={cell}>{TICKET_TYPES[ticket.type]}</td>
                    <td style={cell}>{TICKET_STATUSES[ticket.status]}</td>
                    <td style={cell}>{TICKET_PRIORITIES[ticket.priority]}</td>
                    <td style={cell}>{new Date(ticket.createdAt).toLocaleDateString('de-DE')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && !loadError && totalPages > 1 && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 15, color: '#aaa' }}>
            <button type="button" style={button} disabled={filter.page <= 1} onClick={() => setFilter({ ...filter, page: filter.page - 1 })}>Zurück</button>
            Seite {filter.page} von {totalPages}
            <button type="button" style={button} disabled={filter.page >= totalPages} onClick={() => setFilter({ ...filter, page: filter.page + 1 })}>Weiter</button>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
