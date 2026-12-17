import { useCallback, useEffect, useState } from 'react';
import { OFFICE_EMAIL, OFFICE_PHONE } from '../components/PublicShell';
import kairosLogo from '../assets/kairos-logo.png';
import './ParentPortal.css';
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

const formatMoney = (cents) => `$${(Number(cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatDate = (iso) => {
  if (!iso) return '';
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const formatTime = (hhmm, withSuffix = true) => {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')}${withSuffix ? ` ${suffix}` : ''}`;
};
const joinDays = (days) => (days.length <= 1 ? days.join('') : `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}`);
const formatSchedule = (schedule) => {
  if (!schedule) return '';
  const days = joinDays((schedule.weekdays || []).map((d) => WEEKDAY_ABBREVIATIONS[d]).filter(Boolean));
  let time = '';
  if (schedule.startTime && schedule.endTime) {
    const sameHalf = (Number(schedule.startTime.split(':')[0]) >= 12) === (Number(schedule.endTime.split(':')[0]) >= 12);
    time = `${formatTime(schedule.startTime, !sameHalf)} to ${formatTime(schedule.endTime)}`;
  } else if (schedule.startTime) {
    time = formatTime(schedule.startTime);
  }
  return [days, time].filter(Boolean).join(', ');
};
const CLASS_STATUS = { active: '', pending_payment: 'Starts once the registration fee is paid', waitlisted: 'On the waitlist' };
const CARD_STATUS = {
  on_file: 'A card is on file.',
  requested: 'We sent you a link to add a card. Check your email, or call the office.',
  none: 'No card on file. Call the office if you want to add one.'
};
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const initials = (name) => String(name || '').trim().split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase();

const Icon = ({ path, size = 20 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>
);
const MailIcon = (props) => <Icon {...props} path={<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>} />;
const CheckIcon = (props) => <Icon {...props} path={<path d="M20 6 9 17l-5-5" />} />;
const AlertIcon = (props) => <Icon {...props} path={<><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></>} />;
const CardIcon = (props) => <Icon {...props} path={<><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" /></>} />;

const Shell = ({ onSignOut, children }) => (
  <div className="pp">
    <header className="pp-header">
      <div className="pp-wrap">
        <img src={kairosLogo} alt="Kairos Learning Solutions" className="pp-logo" />
        {onSignOut && <button type="button" className="pp-btn pp-btn-ghost" onClick={onSignOut}>Sign out</button>}
      </div>
    </header>
    {children}
    <footer className="pp-footer">
      <div className="pp-wrap">
        <p>Questions about classes or a bill? We're happy to help.</p>
        <p>Call <a href={`tel:${OFFICE_PHONE.replace(/\D/g, '')}`} style={{ whiteSpace: 'nowrap' }}>{OFFICE_PHONE}</a> or email <a href={`mailto:${OFFICE_EMAIL}`}>{OFFICE_EMAIL}</a></p>
        <div className="pp-footer-links">
          <a href="/privacy-policy">Privacy Policy</a>
          <a href="/terms">Terms of Service</a>
        </div>
      </div>
    </footer>
  </div>
);

const Band = ({ title, children }) => (
  <section className="pp-band">
    <div className="pp-wrap">
      <h1>{title}</h1>
      {children}
    </div>
  </section>
);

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
      <Shell>
        <main className="pp-main pp-band" style={{ paddingTop: 40 }}>
          <div className="pp-wrap pp-signin">
            <div className="pp-card">
              <div className="pp-icon-circle"><MailIcon size={24} /></div>
              <h1 style={{ fontSize: '1.9rem' }}>Check your email</h1>
              <p className="pp-lede">We sent a sign-in link to <strong>{email.trim()}</strong>. Open it on this phone or computer and you'll land on your family page.</p>
              <p className="pp-note">The link works once. Don't see it? Check your spam folder, or send another.</p>
              <button type="button" className="pp-btn pp-btn-outline pp-btn-block" style={{ marginTop: 20 }} onClick={() => setSent(false)}>Use a different email</button>
            </div>
          </div>
        </main>
      </Shell>
    );
  }

  return (
    <Shell>
      <main className="pp-main pp-band" style={{ paddingTop: 40 }}>
        <div className="pp-wrap pp-signin">
          <div className="pp-card">
            <h1 style={{ fontSize: '1.9rem' }}>Parent sign in</h1>
            <p className="pp-lede" style={{ marginBottom: 22 }}>See your kids' classes and pay your invoices. Enter the email you use with Kairos and we'll send you a link to sign in.</p>
            {error && <div className="pp-error" role="alert">{error}</div>}
            <form onSubmit={submit} noValidate>
              <label className="pp-label" htmlFor="portal-email">Email</label>
              <input
                id="portal-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="you@example.com"
                className="pp-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <button type="submit" className="pp-btn pp-btn-primary pp-btn-block" disabled={busy}>{busy ? 'Sending...' : 'Email me a sign-in link'}</button>
            </form>
            <p className="pp-note">No password to remember. We email you a fresh link each time.</p>
          </div>
        </div>
      </main>
    </Shell>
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
    <Shell>
      <main className="pp-main pp-band" style={{ paddingTop: 40 }}>
        <div className="pp-wrap pp-signin">
          <div className="pp-card">
            <h1 style={{ fontSize: '1.9rem' }}>Confirm your email</h1>
            <p className="pp-lede" style={{ marginBottom: 22 }}>You opened the link on a different phone or computer. Enter the same email to finish signing in.</p>
            {error && <div className="pp-error" role="alert">{error}</div>}
            <form onSubmit={submit} noValidate>
              <label className="pp-label" htmlFor="portal-confirm-email">Email</label>
              <input id="portal-confirm-email" type="email" inputMode="email" autoComplete="email" className="pp-input" value={email} onChange={(e) => setEmail(e.target.value)} />
              <button type="submit" className="pp-btn pp-btn-primary pp-btn-block" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
            </form>
          </div>
        </div>
      </main>
    </Shell>
  );
};

const UnpaidInvoice = ({ invoice }) => {
  const label = invoice.number ? `Invoice ${invoice.number}` : 'Invoice';
  return (
    <li className="pp-card">
      <div className="pp-invoice-top">
        <div>
          <div className="pp-invoice-title">{label}</div>
          <div className="pp-meta">Sent {formatDate(invoice.sentAt)} · <span className="pp-due-tag">Due</span></div>
        </div>
        <div className="pp-amount">{formatMoney(invoice.totalCents)}</div>
      </div>
      <ul className="pp-lines">
        {invoice.lines.map((line, index) => (
          <li key={index}><span>{line.description}</span><span>{formatMoney(line.amountCents)}</span></li>
        ))}
      </ul>
      <div className="pp-pay">
        {invoice.payUrl
          ? (
            <a
              href={invoice.payUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="pp-btn pp-btn-primary pp-btn-block"
              aria-label={`Pay ${invoice.number ? `invoice ${invoice.number}` : 'invoice'}, ${formatMoney(invoice.totalCents)}`}
            >
              Pay {formatMoney(invoice.totalCents)}
            </a>
          )
          : <p className="pp-meta">Pay from the invoice email, or call the office.</p>}
      </div>
    </li>
  );
};

const Overview = ({ data }) => {
  const unpaid = data.invoices.filter((invoice) => invoice.status === 'unpaid');
  const paid = data.invoices.filter((invoice) => invoice.status === 'paid');
  const dueCents = unpaid.reduce((sum, invoice) => sum + (invoice.totalCents || 0), 0);
  const name = firstName(data.family.contactName);
  const cardOnFile = data.card.status === 'on_file';

  return (
    <>
      <Band title={name ? `Hi, ${name}` : 'Your family'}>
        <p className="pp-lede">Signed in as {data.family.signedInAs}</p>
        <div className="pp-due">
          {unpaid.length > 0 ? (
            <>
              <div>
                <div className="pp-due-label">Balance due</div>
                <div className="pp-due-amount">{formatMoney(dueCents)}</div>
              </div>
              <a href="#invoices" className="pp-btn pp-btn-primary">{unpaid.length === 1 ? 'See invoice' : `See ${unpaid.length} invoices`}</a>
            </>
          ) : (
            <div className="pp-due-clear"><CheckIcon /> You're all paid up. Thank you!</div>
          )}
        </div>
      </Band>

      <main className="pp-main">
        <div className="pp-wrap">
          <section className="pp-section" id="invoices" aria-labelledby="pp-invoices">
            <h2 id="pp-invoices">Invoices</h2>
            {data.invoices.length === 0 && <div className="pp-card"><p className="pp-meta">No invoices yet.</p></div>}
            {unpaid.length > 0 && (
              <>
                <ul className="pp-stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {unpaid.map((invoice) => <UnpaidInvoice key={invoice.id} invoice={invoice} />)}
                </ul>
                <p className="pp-note">Pay opens QuickBooks' secure payment page in a new tab. It can take a few minutes to show as paid here.</p>
              </>
            )}
            {paid.length > 0 && (
              <>
                <h3 className="pp-subhead">Paid</h3>
                <div className="pp-card">
                  <ul className="pp-paid-list">
                    {paid.map((invoice) => (
                      <li key={invoice.id}>
                        <div>
                          <div style={{ fontWeight: 600 }}>{invoice.number ? `Invoice ${invoice.number}` : 'Invoice'}</div>
                          <div className="pp-paid-check"><CheckIcon size={16} /> Paid{invoice.paidAt ? ` ${formatDate(invoice.paidAt)}` : ''}</div>
                        </div>
                        <div style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{formatMoney(invoice.totalCents)}</div>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )}
          </section>

          <section className="pp-section" aria-labelledby="pp-kids">
            <h2 id="pp-kids">Your kids</h2>
            {data.children.length === 0 && <div className="pp-card"><p className="pp-meta">We don't have any students on file for this email yet.</p></div>}
            <div className="pp-stack">
              {data.children.map((child) => (
                <div key={child.id} className="pp-card">
                  <div className="pp-kid-top">
                    <div className="pp-avatar" aria-hidden="true">{initials(child.name)}</div>
                    <div>
                      <div className="pp-kid-name">{child.name}</div>
                      {child.waiverSigned
                        ? <span className="pp-status pp-status-ok"><CheckIcon size={16} /> Waiver signed</span>
                        : <span className="pp-status pp-status-todo"><AlertIcon size={16} /> Waiver not signed yet</span>}
                    </div>
                  </div>
                  {child.classes.length === 0
                    ? <p className="pp-meta" style={{ marginTop: 12 }}>No current classes.</p>
                    : (
                      <ul className="pp-classes">
                        {child.classes.map((cls, index) => (
                          <li key={`${cls.name}-${index}`}>
                            <div className="pp-class-name">{cls.name}</div>
                            {formatSchedule(cls.schedule) && <div className="pp-meta">{formatSchedule(cls.schedule)}</div>}
                            {CLASS_STATUS[cls.status] && <div className="pp-status pp-status-todo" style={{ marginTop: 2 }}>{CLASS_STATUS[cls.status]}</div>}
                          </li>
                        ))}
                      </ul>
                    )}
                </div>
              ))}
            </div>
          </section>

          <section className="pp-section" aria-labelledby="pp-card">
            <h2 id="pp-card">Card on file</h2>
            <div className="pp-card" style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
              <div className="pp-avatar" aria-hidden="true"><CardIcon /></div>
              <p className={cardOnFile ? '' : 'pp-meta'}>{CARD_STATUS[data.card.status] || CARD_STATUS.none}</p>
            </div>
          </section>
        </div>
      </main>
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

  if (stage === 'signIn') return <SignIn initialError={error} />;
  if (stage === 'confirmEmail') return <ConfirmEmail onDone={load} />;
  return (
    <Shell onSignOut={stage === 'overview' || stage === 'error' ? handleSignOut : undefined}>
      {(stage === 'checking' || stage === 'loading') && (
        <main className="pp-main"><div className="pp-wrap"><p className="pp-meta" role="status">Loading...</p></div></main>
      )}
      {stage === 'error' && (
        <main className="pp-main pp-band" style={{ paddingTop: 40 }}>
          <div className="pp-wrap pp-signin">
            <div className="pp-card">
              <div className="pp-error" role="alert">{error}</div>
              <p className="pp-meta" style={{ marginBottom: 18 }}>Call us at <a href={`tel:${OFFICE_PHONE.replace(/\D/g, '')}`}>{OFFICE_PHONE}</a> and we'll get your email linked.</p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" className="pp-btn pp-btn-primary" onClick={load}>Try again</button>
                <button type="button" className="pp-btn pp-btn-outline" onClick={handleSignOut}>Use a different email</button>
              </div>
            </div>
          </div>
        </main>
      )}
      {stage === 'overview' && data && <Overview data={data} />}
    </Shell>
  );
};

export default ParentPortal;
