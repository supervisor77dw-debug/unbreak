import { useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/router';
import AdminLayout from '../../../components/AdminLayout';

const URL = '/api/admin/settings/order-confirmation';
const STATE = { on: 'eingeschaltet', off: 'ausgeschaltet', unknown: 'nicht lesbar' };

export default function EmailSettingsPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [setting, setSetting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (status === 'unauthenticated') router.push('/admin/login');
  }, [status, router]);

  async function load(options) {
    const res = await fetch(URL, options);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Fehler');
    setSetting(data);
  }

  useEffect(() => {
    if (session?.user) load().catch(error => setMessage(error.message));
  }, [session]);

  async function toggle() {
    const enabled = setting.state !== 'on';
    if (!enabled && !confirm('Bestellbestätigungen an Kunden ausschalten? Bestellungen, die bis zum Wiedereinschalten entstehen, werden nie automatisch bestätigt.')) return;
    setBusy(true);
    setMessage('');
    try {
      await load({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) });
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminLayout>
      <h1>E-Mails</h1>
      <h2>Bestellbestätigung an Kunden</h2>
      <p data-state={setting?.state}>Zustand: <strong>{setting ? STATE[setting.state] : 'wird geladen'}</strong></p>
      {setting && !setting.available && <p>Der Schalter ist noch nicht eingerichtet; Bestätigungen werden wie bisher versendet.</p>}
      <button type="button" onClick={toggle} disabled={busy || !setting?.available}>
        {setting?.state === 'on' ? 'Ausschalten' : 'Einschalten'}
      </button>
      {message && <p role="alert">{message}</p>}
      {setting && (
        <section data-rollback>
          <h2>Vor einem Rückbau der Website</h2>
          <p>Der frühere Stand kennt diesen Schalter nicht und sendet bei erneuter Zustellung eines Stripe-Ereignisses.</p>
          <p>{setting.rollback
            ? `Bezahlte Bestellungen ohne Versandanspruch: ${setting.rollback.complete ? '' : 'mindestens '}${setting.rollback.count}`
            : 'Offene Bestellungen nicht ermittelbar: keinen Rückbau freigeben.'}</p>
          {setting.rollback?.orders.length > 0 && <p>{setting.rollback.orders.join(', ')}</p>}
        </section>
      )}
      <p>Die interne Meldung „Neue Bestellung“ wird von diesem Schalter nicht berührt.</p>
    </AdminLayout>
  );
}
