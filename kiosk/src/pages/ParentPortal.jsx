import { useCallback, useEffect, useState } from 'react';
import { OFFICE_EMAIL, OFFICE_PHONE } from '../components/PublicShell';
import kairosLogo from '../assets/kairos-logo.png';
import './ParentPortal.css';
import ParentPortalSchedule from './ParentPortalSchedule';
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

const formatMoney = (cents) => {
  const amount = Number(cents || 0) / 100;
  return `${amount < 0 ? '-' : ''}$${Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
// What is still owed on an unpaid invoice.
const owedOn = (invoice) => invoice.balanceCents ?? invoice.totalCents;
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
// Class schedules store ISO weekdays: 1 is Monday, 7 is Sunday.
const ISO_WEEKDAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const joinDays = (days) => (days.length <= 1 ? days.join('') : `${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}`);
const formatSchedule = (schedule) => {
  if (!schedule) return '';
  const days = joinDays((schedule.weekdays || []).map((d) => ISO_WEEKDAYS[d]).filter(Boolean));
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
const ClockIcon = (props) => <Icon {...props} path={<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>} />;

const TONES = ['sage', 'butter', 'sky', 'rose'];
const toneFor = (id) => TONES[Array.from(String(id)).reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % TONES.length];
const telHref = `tel:${OFFICE_PHONE.replace(/\D/g, '')}`;

const Footer = () => (
  <footer className="pp-foot">
    <p>Questions? Call <a href={telHref}>{OFFICE_PHONE}</a> or email <a href={`mailto:${OFFICE_EMAIL}`}>{OFFICE_EMAIL}</a></p>
    <div className="pp-foot-links">
      <a href="/privacy-policy">Privacy Policy</a>
      <a href="/terms">Terms of Service</a>
    </div>
  </footer>
);

// Sign-in pages: the logo above one centered card.
const AuthFrame = ({ children }) => (
  <div className="pp">
    <main className="pp-auth">
      <img src={kairosLogo} alt="Kairos Learning Solutions" className="pp-logo" />
      <div className="pp-card pp-auth-card">{children}</div>
    </main>
    <Footer />
  </div>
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
      <AuthFrame>
        <div className="pp-sent-icon"><MailIcon size={26} /></div>
        <h1 className="pp-auth-title">Check your email</h1>
        <p className="pp-quiet">We sent a sign-in link to <span className="pp-email">{email.trim()}</span>. Open it on this device to see your family's page.</p>
        <p className="pp-small">The link works once. Not there in a minute? Check spam, or send a new one.</p>
        <button type="button" className="pp-btn pp-btn-secondary pp-btn-block" onClick={() => setSent(false)}>Use a different email</button>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <div>
        <h1 className="pp-auth-title">Parent sign in</h1>
        <p className="pp-quiet" style={{ marginTop: 6 }}>See your kids' classes and pay invoices.</p>
      </div>
      {error && <div className="pp-error" role="alert">{error}</div>}
      <form onSubmit={submit} noValidate>
        <div className="pp-field">
          <label className="pp-label" htmlFor="portal-email">Email</label>
          <input
            id="portal-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="The email you gave Kairos"
            className="pp-input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <button type="submit" className="pp-btn pp-btn-primary pp-btn-block" disabled={busy}>{busy ? 'Sending...' : 'Email me a sign-in link'}</button>
      </form>
      <p className="pp-small">No password. We email you a link each time you sign in.</p>
    </AuthFrame>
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
    <AuthFrame>
      <div>
        <h1 className="pp-auth-title">Confirm your email</h1>
        <p className="pp-quiet" style={{ marginTop: 6 }}>You opened the link on a different device. Enter the same email to finish signing in.</p>
      </div>
      {error && <div className="pp-error" role="alert">{error}</div>}
      <form onSubmit={submit} noValidate>
        <div className="pp-field">
          <label className="pp-label" htmlFor="portal-confirm-email">Email</label>
          <input id="portal-confirm-email" type="email" inputMode="email" autoComplete="email" className="pp-input" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <button type="submit" className="pp-btn pp-btn-primary pp-btn-block" disabled={busy}>{busy ? 'Signing in...' : 'Sign in'}</button>
      </form>
    </AuthFrame>
  );
};

// Signed-in pages: the family heading, then sections in one column.
const PortalFrame = ({ head, children }) => (
  <div className="pp">
    <main className="pp-column">
      {head}
      {children}
    </main>
    <Footer />
  </div>
);

const billLabel = (invoice) => (invoice.number ? `Invoice ${invoice.number}` : 'Invoice');

const DueInvoice = ({ invoice }) => (
  <li className="pp-due">
    <div className="pp-due-main">
      <span className="pp-due-name">{billLabel(invoice)}</span>
      <span className="pp-due-amount">{formatMoney(owedOn(invoice))}</span>
    </div>
    <div className="pp-due-when">
      <span className="pp-chip pp-chip-due"><ClockIcon size={14} /> Due</span>
      <span>Sent {formatDate(invoice.sentAt)}</span>
    </div>
    <ul className="pp-due-lines">
      {invoice.lines.map((line, index) => (
        <li key={index}><span>{line.description}</span><span>{formatMoney(line.amountCents)}</span></li>
      ))}
      {owedOn(invoice) < invoice.totalCents && (
        <li><span>Already paid</span><span>{formatMoney(owedOn(invoice) - invoice.totalCents)}</span></li>
      )}
    </ul>
    <div className="pp-pay">
      {invoice.payUrl
        ? (
          <a
            href={invoice.payUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="pp-btn pp-btn-primary pp-btn-block"
            aria-label={`Pay ${invoice.number ? `invoice ${invoice.number}` : 'invoice'}, ${formatMoney(owedOn(invoice))}`}
          >
            Pay {formatMoney(owedOn(invoice))}
          </a>
        )
        : <p className="pp-small">Pay from the invoice email, or call the office.</p>}
    </div>
  </li>
);

const Overview = ({ data, onSignOut }) => {
  const unpaid = data.invoices.filter((invoice) => invoice.status === 'unpaid');
  const name = firstName(data.family.contactName);

  const head = (
    <header className="pp-head">
      <div className="pp-head-row">
        <img src={kairosLogo} alt="Kairos Learning Solutions" className="pp-logo" />
        <button type="button" className="pp-btn pp-btn-quiet" onClick={onSignOut}>Sign out</button>
      </div>
      <div>
        <h1 className="pp-title">{name ? `Hi, ${name}` : 'Your family'}</h1>
        <p className="pp-who">Signed in as {data.family.signedInAs}</p>
      </div>
    </header>
  );

  return (
    <PortalFrame head={head}>
      <section className="pp-section" aria-labelledby="pp-attention">
        <h2 id="pp-attention" className="pp-heading">{unpaid.length ? 'Needs your attention' : 'Payments'}</h2>
        <div className="pp-card">
          {unpaid.length > 0
            ? (
              <>
                <ul>{unpaid.map((invoice) => <DueInvoice key={invoice.id} invoice={invoice} />)}</ul>
                <p className="pp-small" style={{ marginTop: 16 }}>Pay opens QuickBooks' secure checkout in a new tab. It can take a few minutes to show as paid here.</p>
              </>
            )
            : <p className="pp-clear"><CheckIcon /> You're all paid up.</p>}
        </div>
      </section>

      <ParentPortalSchedule />

      <section className="pp-section" aria-labelledby="pp-kids">
        <h2 id="pp-kids" className="pp-heading">Your kids</h2>
        <div className="pp-card pp-card-flush">
          {data.children.length === 0 && <p className="pp-quiet" style={{ padding: '16px 20px' }}>We don't have any students on file for this email yet.</p>}
          {data.children.map((child) => (
            <div key={child.id} className="pp-kid">
              <div className="pp-kid-top">
                <div className={`pp-tile pp-tone-${toneFor(child.id)}`} aria-hidden="true">{initials(child.name)}</div>
                <div>
                  <div className="pp-kid-name">{child.name}</div>
                  {child.waiverSigned
                    ? <span className="pp-inline pp-status-ok"><CheckIcon size={15} /> Waiver signed</span>
                    : <span className="pp-inline pp-status-todo"><AlertIcon size={15} /> Waiver not signed yet</span>}
                </div>
              </div>
              {child.classes.length === 0
                ? <p className="pp-small" style={{ margin: '12px 0 0 56px' }}>No current classes.</p>
                : (
                  <ul className="pp-classes">
                    {child.classes.map((cls, index) => (
                      <li key={`${cls.name}-${index}`}>
                        <div className="pp-class-name">{cls.name}</div>
                        {formatSchedule(cls.schedule) && <div className="pp-small">{formatSchedule(cls.schedule)}</div>}
                        {CLASS_STATUS[cls.status] && <div className="pp-inline pp-status-todo" style={{ marginTop: 2 }}>{CLASS_STATUS[cls.status]}</div>}
                      </li>
                    ))}
                  </ul>
                )}
            </div>
          ))}
        </div>
      </section>

      <section className="pp-section" aria-labelledby="pp-invoices">
        <h2 id="pp-invoices" className="pp-heading">Invoices</h2>
        <div className="pp-card pp-card-flush">
          {data.invoices.length === 0 && <p className="pp-quiet" style={{ padding: '16px 20px' }}>No invoices yet.</p>}
          <ul>
            {data.invoices.map((invoice) => (
              <li key={invoice.id} className="pp-row">
                <div className="pp-row-main">
                  <div className="pp-row-title">{billLabel(invoice)}</div>
                  <div className="pp-row-sub">
                    {invoice.status === 'paid'
                      ? `Paid${invoice.paidAt ? ` ${formatDate(invoice.paidAt)}` : ''}`
                      : `Sent ${formatDate(invoice.sentAt)}`}
                  </div>
                </div>
                <div className="pp-row-end">
                  <span style={{ fontWeight: 600 }}>{formatMoney(invoice.status === 'paid' ? invoice.totalCents : owedOn(invoice))}</span>
                  {invoice.status === 'paid'
                    ? <span className="pp-chip pp-chip-ok"><CheckIcon size={13} /> Paid</span>
                    : <span className="pp-chip pp-chip-due">Due</span>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="pp-section" aria-labelledby="pp-card">
        <h2 id="pp-card" className="pp-heading">Card on file</h2>
        <div className="pp-card pp-card-flush">
          <div className="pp-row">
            <div className="pp-tile pp-tone-sage" aria-hidden="true"><CardIcon /></div>
            <p className="pp-row-main">{CARD_STATUS[data.card.status] || CARD_STATUS.none}</p>
          </div>
        </div>
      </section>
    </PortalFrame>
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
  if (stage === 'overview' && data) return <Overview data={data} onSignOut={handleSignOut} />;
  if (stage === 'error') {
    return (
      <AuthFrame>
        <div className="pp-error" role="alert">{error}</div>
        <p className="pp-quiet">Call us at <a href={telHref}>{OFFICE_PHONE}</a> and we'll get your email linked.</p>
        <button type="button" className="pp-btn pp-btn-primary pp-btn-block" onClick={load}>Try again</button>
        <button type="button" className="pp-btn pp-btn-secondary pp-btn-block" onClick={handleSignOut}>Sign out</button>
      </AuthFrame>
    );
  }
  return (
    <div className="pp"><main className="pp-auth"><p className="pp-quiet" role="status">Loading...</p></main></div>
  );
};

export default ParentPortal;
