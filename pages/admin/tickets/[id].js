import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import Link from 'next/link';
import AdminLayout from '../../../components/AdminLayout';
import { TICKET_PRIORITIES, TICKET_STATUSES, TICKET_TYPES } from '../../../lib/tickets';

const box = { background: '#1a1a1a', padding: 20, borderRadius: 8, marginBottom: 20, color: '#ddd' };
const field = { display: 'block', width: '100%', marginTop: 4, padding: 10, background: '#0f0f0f', color: '#fff', border: '1px solid #333', borderRadius: 4, fontFamily: 'inherit' };
const label = { color: '#aaa', fontSize: 13 };
const options = map => Object.entries(map).map(([value, text]) => <option key={value} value={value}>{text}</option>);

export default function TicketDetailPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const { id } = router.query;
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  const load = async () => {
    try {
      const response = await fetch(`/api/admin/tickets/${encodeURIComponent(id)}`);
      if (!response.ok) throw new Error(`Ticket API answered ${response.status}`);
      setData(await response.json());
    } catch (error) {
      setLoadError(true);
    }
  };

  useEffect(() => {
    if (status === 'authenticated' && id) load();
  }, [status, id]);

  const send = async (path, method, body) => {
    setBusy(true);
    setFeedback('');
    let ok = false;
    try {
      const response = await fetch(`/api/admin/tickets/${encodeURIComponent(id)}${path}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      ok = response.ok;
    } catch (error) { /* reported below */ }
    if (ok) await load();
    setFeedback(ok ? 'Gespeichert' : 'Speichern fehlgeschlagen');
    setBusy(false);
    return ok;
  };

  const addNote = async event => {
    event.preventDefault();
    if (await send('/messages', 'POST', { message: note })) setNote('');
  };

  if (status === 'loading') return <div style={{ padding: 40, color: '#fff' }}>Lädt …</div>;
  if (!session) { router.push('/admin/login'); return null; }

  const ticket = data?.ticket;
  return (
    <AdminLayout>
      <Head><title>Anfrage - UNBREAK ONE</title></Head>
      <div style={{ padding: 40, maxWidth: 1000, margin: '0 auto' }}>
        <p><Link href="/admin/tickets" style={{ color: '#3b82f6' }}>← Alle Anfragen</Link></p>
        {!ticket ? (
          loadError
            ? <p role="alert" style={{ color: '#f87171' }}>Anfrage konnte nicht geladen werden.</p>
            : <p style={{ color: '#888' }}>Lädt …</p>
        ) : (
          <>
            <h1 style={{ color: '#fff' }}>{ticket.subject}</h1>
            <div style={box}>
              <div>{ticket.customer.name} &lt;{ticket.customer.email}&gt;</div>
              <div style={{ color: '#888', fontSize: 13 }}>{TICKET_TYPES[ticket.type]} · angelegt {new Date(ticket.createdAt).toLocaleString('de-DE')}</div>
              <p style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{ticket.message}</p>
            </div>
            <div style={{ ...box, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
              <label style={label}>Status<select aria-label="Status" disabled={busy} value={ticket.status} onChange={e => send('', 'PATCH', { status: e.target.value })} style={field}>{options(TICKET_STATUSES)}</select></label>
              <label style={label}>Priorität<select aria-label="Priorität" disabled={busy} value={ticket.priority} onChange={e => send('', 'PATCH', { priority: e.target.value })} style={field}>{options(TICKET_PRIORITIES)}</select></label>
            </div>
            <p role="status" style={{ color: feedback === 'Gespeichert' ? '#4ade80' : '#f87171', minHeight: 20 }}>{feedback}</p>

            <h2 style={{ color: '#fff', fontSize: 18 }}>Notizen ({data.messages.length})</h2>
            {data.messages.map(message => (
              <div key={message.id} style={box}>
                <div style={{ color: '#888', fontSize: 13 }}>{message.author?.name || message.author?.email || 'Unbekannt'} · {new Date(message.createdAt).toLocaleString('de-DE')}</div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{message.body}</div>
              </div>
            ))}
            <form onSubmit={addNote} style={box}>
              <label style={label}>Neue Notiz<textarea aria-label="Neue Notiz" required rows={4} maxLength={10000} value={note} onChange={e => setNote(e.target.value)} style={field} /></label>
              <p style={{ color: '#888', fontSize: 13 }}>Nur intern. Der Kunde erhält nichts.</p>
              <button type="submit" disabled={busy} style={{ padding: '10px 20px', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer' }}>Notiz speichern</button>
            </form>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
