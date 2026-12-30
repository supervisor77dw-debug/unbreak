import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import Head from 'next/head';
import { getCart } from '../lib/cart';
import { ts } from '../lib/i18n-shop';
import { mailState, orderSaved } from '../lib/orders/mailNotice';

export default function Success() {
  const router = useRouter();
  const { session_id } = router.query;
  const [orderData, setOrderData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isClient, setIsClient] = useState(false); // Fix SSR hydration

  // Fix SSR/Client hydration mismatch for i18n
  useEffect(() => {
    setIsClient(true);
  }, []);

  useEffect(() => {
    // Add spinner animation
    const style = document.createElement('style');
    style.textContent = `
      @keyframes spin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }
    `;
    document.head.appendChild(style);
    return () => document.head.removeChild(style);
  }, []);

  useEffect(() => {
    if (!session_id) {
      // opened by hand or with a cut-off address: say so instead of spinning for ever
      if (router.isReady) { setError('none'); setLoading(false); }
      return;
    }

    const finalize = async () => {
      try {
        const isPreview = window.location.hostname.includes('vercel.app');
        if (isPreview) {
          console.log('[SUCCESS] session_id=%s', session_id);
        }

        // 1. Fetch order data first (to display order number immediately)
        const orderResponse = await fetch(`/api/order/by-session?session_id=${session_id}`);
        const orderData = await orderResponse.json();

        if (orderResponse.ok && orderData.found) {
          console.log('[SUCCESS] ✅ Order fetched:', orderData.order_number || orderData.order_id);
          setOrderData(orderData);
        } else {
          console.warn('[SUCCESS] ⚠️ Order fetch failed, using finalize fallback');
        }

        // 2. Call finalize API to verify payment and update order
        const response = await fetch('/api/checkout/finalize', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ session_id }),
        });

        const data = await response.json();

        if (isPreview) {
          console.log('[SUCCESS] finalize status=%d', response.status);
          console.log('[SUCCESS] finalize data:', data);
        }

        if (!response.ok) {
          if (data.error === 'Payment not completed') {
            setError('unpaid');
            setLoading(false);
            return;
          }
          throw new Error(data.error || 'Finalize failed');
        }

        // once per payment: reloading this page must not empty a cart filled since then
        if (data.cleared && localStorage.getItem('unbreak_cleared_session') !== session_id) {
          // Clear cart (only after payment verified)
          const cart = getCart();
          cart.clear();
          localStorage.setItem('unbreak_cleared_session', session_id);
          
          if (isPreview) {
            console.log('[SUCCESS] cart cleared');
          }
        }

        // Merge finalize data with order data (finalize may have more info)
        // Prefer finalize data over initial fetch (finalize has Stripe customer details)
        setOrderData(prev => ({
          ...prev,
          ...data,
          ...data.order,
          // Ensure these fields are present
          order_number: data.order_number || data.order?.order_number || prev?.order_number,
          total_amount_cents: data.total_amount_cents || data.order?.total_amount_cents || prev?.total_amount_cents,
          customer_email: data.customer_email || data.order?.customer_email || prev?.customer_email,
        }));
        setLoading(false);

      } catch (err) {
        console.error('[SUCCESS] Finalize error:', err);
        setError(err.message);
        setLoading(false);
      }
    };

    finalize();
  }, [session_id, router.isReady]);

  if (loading) {
    return (
      <>
        <Head>
          <title>{isClient ? ts('success.loading.title') : 'Processing Order'} – UNBREAK ONE</title>
          <meta name="robots" content="noindex, nofollow" />
        </Head>
        <div style={styles.container}>
          <div style={styles.card}>
            <div style={styles.spinner}></div>
            <p style={styles.loadingText}>{isClient ? ts('success.loading.message') : 'Processing your order...'}</p>
          </div>
        </div>
      </>
    );
  }

  if (error) {
    // Don't render i18n content until client-side hydration complete
    if (!isClient) {
      return (
        <div style={styles.container}>
          <div style={styles.card}>
            <p>Loading...</p>
          </div>
        </div>
      );
    }

    if (error === 'unpaid' || error === 'none') {
      return (
        <>
          <Head>
            <title>{ts(`success.${error}.heading`)} – UNBREAK ONE</title>
            <meta name="robots" content="noindex, nofollow" />
          </Head>
          <div style={styles.container}>
            <div style={styles.card}>
              <h1 style={styles.title}>{ts(`success.${error}.heading`)}</h1>
              <p style={styles.message}>{ts(`success.${error}.message`)}</p>
              <button onClick={() => router.push(error === 'unpaid' ? '/cart' : '/shop')} style={styles.primaryButton}>
                {ts(error === 'unpaid' ? 'success.unpaid.toCart' : 'success.error.backToShop')}
              </button>
            </div>
          </div>
        </>
      );
    }

    return (
      <>
        <Head>
          <title>{ts('success.error.title')} – UNBREAK ONE</title>
          <meta name="robots" content="noindex, nofollow" />
        </Head>
        <div style={styles.container}>
          <div style={styles.card}>
            <h1 style={styles.title}>{ts('success.error.heading')}</h1>
            <p style={styles.message}>{error}</p>
            <button 
              onClick={() => router.push('/shop')}
              style={styles.primaryButton}
            >
              {ts('success.error.backToShop')}
            </button>
          </div>
        </div>
      </>
    );
  }

  // Don't render i18n content until client-side hydration complete
  if (!isClient) {
    return (
      <div style={styles.container}>
        <div style={styles.card}>
          <div style={styles.spinner}></div>
          <p style={styles.loadingText}>Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <Head>
        <title>{ts('success.success.title')} – UNBREAK ONE</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>

      <div style={styles.container}>
        <div style={styles.card}>
          <div style={styles.icon}>
            <svg viewBox="0 0 24 24" style={styles.checkmark}>
              <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>

          <h1 style={styles.title}>{ts('success.success.heading')}</h1>
          
          <p style={styles.message}>
            {ts(orderSaved(orderData) ? 'success.success.saved' : 'success.success.message')}
          </p>

          {(orderData?.order_number || orderData?.order_id) && (
            <div style={styles.orderInfo}>
              <p style={styles.orderLabel}>{ts('success.orderInfo.orderNumber')}</p>
              <p style={styles.orderId}>{orderData.order_number || `#${orderData.order_id?.substring(0, 8).toUpperCase()}`}</p>
              {orderData.total_amount_cents && (
                <>
                  <p style={styles.orderLabel}>{ts('success.orderInfo.totalAmount')}</p>
                  <p style={styles.orderId}>
                    €{(orderData.total_amount_cents / 100).toFixed(2)}
                  </p>
                </>
              )}
              {orderData.customer_email && (
                <>
                  <p style={styles.orderLabel}>Email</p>
                  <p style={styles.orderId}>{orderData.customer_email}</p>
                </>
              )}
            </div>
          )}

          <div style={styles.nextSteps}>
            <h3 style={styles.nextStepsTitle}>{ts('success.nextSteps.title')}</h3>
            <ul style={styles.stepsList}>
              <li data-mail-state={mailState(orderData)}>{ts(`success.mail.${mailState(orderData)}`)}</li>
              <li>{ts('success.nextSteps.step2')}</li>
              <li>{ts('success.nextSteps.step3')}</li>
              <li>{ts('success.nextSteps.step4')}</li>
            </ul>
          </div>

          <div style={styles.actions}>
            <button 
              onClick={() => router.push('/')}
              style={styles.primaryButton}
            >
              {ts('success.actions.toHome')}
            </button>
            <button 
              onClick={() => router.push('/shop')}
              style={styles.secondaryButton}
            >
              {ts('success.actions.continueShopping')}
            </button>
          </div>

          <div style={styles.support}>
            <p>
              {ts('success.support.question')}<br />
              <a href="/kontakt" style={styles.supportLink}>{ts('success.support.contactUs')}</a>
            </p>
          </div>
        </div>
      </div>
    </>
  );
}

const styles = {
  container: {
    minHeight: '100vh',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'linear-gradient(135deg, #0A6C74 0%, #1A1A1A 100%)',
    padding: '40px 20px',
  },
  card: {
    background: 'rgba(255, 255, 255, 0.95)',
    backdropFilter: 'blur(16px)',
    borderRadius: '12px',
    padding: '60px 40px',
    maxWidth: '600px',
    width: '100%',
    boxShadow: '0 20px 60px rgba(0, 0, 0, 0.3)',
    textAlign: 'center',
  },
  icon: {
    width: '80px',
    height: '80px',
    background: 'linear-gradient(135deg, #0A6C74, #084F55)',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    margin: '0 auto 30px',
  },
  checkmark: {
    width: '40px',
    height: '40px',
    stroke: 'white',
    strokeWidth: '3',
    fill: 'none',
  },
  title: {
    fontSize: '32px',
    fontWeight: '700',
    color: '#1A1A1A',
    marginBottom: '20px',
  },
  message: {
    fontSize: '16px',
    lineHeight: '1.6',
    color: '#4A5568',
    marginBottom: '30px',
  },
  orderInfo: {
    background: '#F7FAFC',
    padding: '20px',
    borderRadius: '8px',
    marginBottom: '30px',
  },
  orderLabel: {
    fontSize: '14px',
    color: '#718096',
    marginBottom: '5px',
  },
  orderId: {
    fontSize: '16px',
    fontWeight: '600',
    color: '#2D3748',
    fontFamily: 'monospace',
  },
  nextSteps: {
    textAlign: 'left',
    background: '#F7FAFC',
    padding: '25px',
    borderRadius: '8px',
    marginBottom: '30px',
  },
  nextStepsTitle: {
    fontSize: '18px',
    fontWeight: '600',
    color: '#2D3748',
    marginBottom: '15px',
  },
  stepsList: {
    listStyle: 'none',
    padding: 0,
    margin: 0,
  },
  actions: {
    display: 'flex',
    gap: '15px',
    marginBottom: '30px',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  primaryButton: {
    padding: '12px 30px',
    background: 'linear-gradient(135deg, #0A6C74, #084F55)',
    color: 'white',
    border: 'none',
    borderRadius: '8px',
    fontSize: '16px',
    fontWeight: '600',
    cursor: 'pointer',
    transition: 'transform 0.2s',
  },
  secondaryButton: {
    padding: '12px 30px',
    background: 'white',
    color: '#0A6C74',
    border: '2px solid #0A6C74',
    borderRadius: '8px',
    fontSize: '16px',
    fontWeight: '600',
    cursor: 'pointer',
    transition: 'transform 0.2s',
  },
  support: {
    paddingTop: '20px',
    borderTop: '1px solid #E2E8F0',
  spinner: {
    width: '50px',
    height: '50px',
    border: '4px solid #E2E8F0',
    borderTop: '4px solid #0A6C74',
    borderRadius: '50%',
    animation: 'spin 1s linear infinite',
    margin: '0 auto 20px',
  },
  loadingText: {
    fontSize: '16px',
    color: '#4A5568',
  },
    fontSize: '14px',
    color: '#718096',
  },
  supportLink: {
    color: '#0A6C74',
    fontWeight: '600',
    textDecoration: 'none',
  },
};
