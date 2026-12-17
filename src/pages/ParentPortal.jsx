import { useCallback, useEffect, useState } from 'react';
import PublicShell, { PublicCard, OfficeContact } from '../components/PublicShell';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import { inputStyle, labelStyle } from '../styles/common';
import { WEEKDAY_ABBREVIATIONS } from '../constants/schedule';
import { getCallableErrorInfo } from '../services/callableErrors';
import {
  completePortalSignIn,
  getParentOverview,
  getRememberedEmail,
  isPortalSignInLink,
  sendPortalSignInLink,
  signOutParent,
  watchParent
} from '../services/parentPortalService';

// Parent portal, first version: sign in with an emailed link, then one page
// showing the family's kids, classes, invoices (with a QuickBooks Pay
// button on unpaid ones), waiver status and card-on-file status. All data
// comes from getParentOverview, which only ever returns the signed-in
// parent's own family.

const BRAND = '#4e6b35';
const sectionTitle = { fontSize: '18px', fontWeight: 700, margin: '0 0 12px' };
const muted = { fontSize: '14px', color: '#4b5563', lineHeight: 1.5, margin: 0 };
const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' };

const formatMoney = (cents) => `$${(Number(cents || 0) / 100).toFixed(2)}`;
const formatDate = (iso) => {
  if (!iso) return '';
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const formatTime = (hhmm) => {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${suffix}`;
};
const formatSchedule = (schedule) => {
  if (!schedule) return '';
  const days = (schedule.weekdays || []).map((d) => WEEKDAY_ABBREVIATIONS[d]).filter(Boolean).join(', ');
  const time = schedule.startTime ? `${formatTime(schedule.startTime)} to ${formatTime(schedule.endTime)}` : '';
  return [days, time].filter(Boolean).join(', ');
};
const CLASS_STATUS = { active: '', pending_payment: 'Waiting on registration fee', waitlisted: 'Waitlisted' };
const CARD_STATUS = {
  on_file: 'A card is on file.',
  requested: 'We sent you a link to add a card. Check your email, or call the office.',
  none: 'No card on file. Call the office if you want to add one.'
};

const SignIn = ({ initialError }) => {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError || '');

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter the email address you gave us.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await sendPortalSignInLink(email);
      setSent(true);
    } catch (err) {
      console.error('Could not send sign-in link:', err);
      setError('We could not send the link. Please try again, or call the office.');
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <PublicCard>
        <h1 style={sectionTitle}>Check your email</h1>
        <p style={muted}>We sent a sign-in link to <strong>{email.trim()}</strong>. Open it on this device to see your family's page. The link works once.</p>
      </PublicCard>
    );
  }

  return (
    <PublicCard>
      <h1 style={sectionTitle}>Parent sign in</h1>
      <p style={{ ...muted, marginBottom: '16px' }}>Enter the email you use with Kairos and we'll email you a sign-in link. No password needed.</p>
      {error && <Notice tone="error" style={{ marginBottom: '12px' }}>{error}</Notice>}
      <form onSubmit={submit} noValidate>
        <label style={labelStyle} htmlFor="portal-email">Email</label>
        <input
          id="portal-email"
          type="email"
          autoComplete="email"
          style={{ ...inputStyle, marginBottom: '14px' }}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Button type="submit" disabled={busy}>{busy ? 'Sending...' : 'Email me a sign-in link'}</Button>
      </form>
    </PublicCard>
  );
};

const ConfirmEmail = ({ onDone }) => {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await completePortalSignIn(email);
      onDone();
    } catch (err) {
      console.error('Sign-in link failed:', err);
      setError('That link did not work. It may have expired or been used already. Request a new one below.');
      setBusy(false);
    }
  };
  return (
    <PublicCard>
      <h1 style={sectionTitle}>Confirm your email</h1>
      <p style={{ ...muted, marginBottom: '16px' }}>You opened the link on a different device. Enter the same email to finish signing in.</p>
      {error && <Notice tone="error" style={{ marginBottom: '12px' }}>{error}</Notice>}
      <form onSubmit={submit} noValidate>
        <label style={labelStyle} htmlFor="portal-confirm-email">Email</label>
        <input id="portal-confirm-email" type="email" autoComplete="email" style={{ ...inputStyle, marginBottom: '14px' }} value={email} onChange={(e) => setEmail(e.target.value)} />
        <Button type="submit" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</Button>
      </form>
    </PublicCard>
  );
};

const Overview = ({ data, onSignOut }) => {
  const unpaid = data.invoices.filter((invoice) => invoice.status === 'unpaid');
  return (
    <>
      <PublicCard>
        <div style={row}>
          <div>
            <h1 style={{ ...sectionTitle, margin: 0 }}>{data.family.contactName ? `Hi, ${data.family.contactName}` : 'Your family'}</h1>
            <p style={muted}>Signed in as {data.family.signedInAs}</p>
          </div>
          <Button variant="secondary" onClick={onSignOut}>Sign out</Button>
        </div>
      </PublicCard>

      <PublicCard>
        <h2 style={sectionTitle}>Your kids</h2>
        {data.children.length === 0 && <p style={muted}>We don't have any students on file for this email yet.</p>}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {data.children.map((child) => (
            <li key={child.id} style={{ borderTop: '1px solid #e5e7eb', paddingTop: '12px' }}>
              <div style={row}>
                <strong>{child.name}</strong>
                <span style={{ fontSize: '14px', color: child.waiverSigned ? BRAND : '#92400e' }}>
                  {child.waiverSigned ? 'Waiver signed' : 'Waiver not signed yet'}
                </span>
              </div>
              {child.classes.length === 0
                ? <p style={muted}>No current classes.</p>
                : (
                  <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
                    {child.classes.map((cls, index) => (
                      <li key={`${cls.name}-${index}`} style={{ fontSize: '14px', lineHeight: 1.6 }}>
                        {cls.name}{formatSchedule(cls.schedule) ? `, ${formatSchedule(cls.schedule)}` : ''}
                        {CLASS_STATUS[cls.status] ? ` (${CLASS_STATUS[cls.status]})` : ''}
                      </li>
                    ))}
                  </ul>
                )}
            </li>
          ))}
        </ul>
      </PublicCard>

      <PublicCard tone={unpaid.length ? 'amber' : 'default'}>
        <h2 style={sectionTitle}>Invoices</h2>
        {data.invoices.length === 0 && <p style={muted}>No invoices yet.</p>}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {data.invoices.map((invoice) => (
            <li key={invoice.id} style={{ borderTop: '1px solid #e5e7eb', paddingTop: '12px' }}>
              <div style={row}>
                <div>
                  <strong>{invoice.number ? `Invoice ${invoice.number}` : 'Invoice'}</strong>
                  {' · '}{formatMoney(invoice.totalCents)}
                  <p style={muted}>
                    {invoice.status === 'paid'
                      ? `Paid${invoice.paidAt ? ` ${formatDate(invoice.paidAt)}` : ''}`
                      : `Sent ${formatDate(invoice.sentAt)}`}
                  </p>
                </div>
                {invoice.status === 'unpaid' && (invoice.payUrl
                  ? (
                    <a
                      href={invoice.payUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Pay ${invoice.number ? `invoice ${invoice.number}` : 'invoice'}, ${formatMoney(invoice.totalCents)}`}
                      style={{ backgroundColor: BRAND, color: 'white', padding: '10px 18px', borderRadius: '8px', fontWeight: 600, textDecoration: 'none' }}
                    >
                      Pay
                    </a>
                  )
                  : <span style={{ fontSize: '14px' }}>Pay from the invoice email, or call the office.</span>)}
              </div>
              <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
                {invoice.lines.map((line, index) => (
                  <li key={index} style={{ fontSize: '14px', lineHeight: 1.6 }}>{line.description} · {formatMoney(line.amountCents)}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        {unpaid.length > 0 && <p style={{ ...muted, marginTop: '12px' }}>Pay opens QuickBooks' secure payment page. It can take a few minutes to show as paid here.</p>}
      </PublicCard>

      <PublicCard>
        <h2 style={sectionTitle}>Card on file</h2>
        <p style={muted}>{CARD_STATUS[data.card.status] || CARD_STATUS.none}</p>
      </PublicCard>

    </>
  );
};

const ParentPortal = () => {
  // checking -> signIn | confirmEmail | loading -> overview | error
  const [stage, setStage] = useState('checking');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setStage('loading');
    setError('');
    try {
      setData(await getParentOverview());
      setStage('overview');
    } catch (err) {
      const info = getCallableErrorInfo(err);
      // permission-denied here means the email isn't linked to a family.
      setError(info.code === 'permission-denied'
        ? 'We could not find a family for this email. Please call the office.'
        : info.message);
      setStage('error');
    }
  }, []);

  useEffect(() => {
    let finishedLink = false;
    const startFromLink = async () => {
      if (!isPortalSignInLink()) return false;
      const remembered = getRememberedEmail();
      if (!remembered) {
        setStage('confirmEmail');
        return true;
      }
      try {
        await completePortalSignIn(remembered);
      } catch (err) {
        console.error('Sign-in link failed:', err);
        setError('That link did not work. It may have expired or been used already. Request a new one below.');
        window.history.replaceState(null, '', '/portal');
      }
      return false;
    };

    let unsubscribe = () => {};
    startFromLink().then((waitingForEmail) => {
      finishedLink = waitingForEmail;
      unsubscribe = watchParent((user) => {
        if (finishedLink) return;
        if (user) load();
        else setStage('signIn');
      });
    });
    return () => unsubscribe();
  }, [load]);

  const handleSignOut = async () => {
    await signOutParent();
    setData(null);
    setError('');
    setStage('signIn');
  };

  return (
    <PublicShell card={false} showLegalLinks>
      {(stage === 'checking' || stage === 'loading') && (
        <PublicCard><p style={muted} role="status">Loading...</p></PublicCard>
      )}
      {stage === 'signIn' && <SignIn initialError={error} />}
      {stage === 'confirmEmail' && <ConfirmEmail onDone={load} />}
      {stage === 'error' && (
        <PublicCard>
          <Notice tone="error" style={{ marginBottom: '12px' }}>{error}</Notice>
          <p style={{ ...muted, marginBottom: '12px' }}><OfficeContact /></p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <Button onClick={load}>Try again</Button>
            <Button variant="secondary" onClick={handleSignOut}>Sign out</Button>
          </div>
        </PublicCard>
      )}
      {stage === 'overview' && data && <Overview data={data} onSignOut={handleSignOut} />}
    </PublicShell>
  );
};

export default ParentPortal;
