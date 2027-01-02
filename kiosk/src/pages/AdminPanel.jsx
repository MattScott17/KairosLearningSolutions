import { textSize, shadow } from '../styles/scale';
import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import CustomerBilling from '../components/CustomerBilling';
import AdminRoomsTab from '../components/rooms/AdminRoomsTab';
// Loaded only when an owner opens Classes, so it doesn't weigh on every admin visit.
const AdminClassesTab = lazy(() => import('../components/classes/AdminClassesTab'));
import AdminTutorsTab from '../components/tutors/AdminTutorsTab';
import Notice from '../components/ui/Notice';
import AdminSidebar from '../components/admin/AdminSidebar';
import AdminMobileNav from '../components/admin/AdminMobileNav';
import PayrollTab from '../components/admin/PayrollTab';
import RatesTab from '../components/admin/RatesTab';
import StudentsTab from '../components/admin/StudentsTab';
import AccountsTab from '../components/admin/AccountsTab';
import SettingsTab from '../components/admin/SettingsTab';
import WebsiteTab from '../components/admin/WebsiteTab';
import { ADMIN_SECTIONS } from '../components/admin/adminSections';
import { useEmployeesAndRates, useStudentsData, useAccountsData, getChangedRateEntries } from '../components/admin/useAdminData';
import useAdminLayout from '../components/admin/useAdminLayout';
import { businessZone } from '@shared/time-zone.mjs';
import { payPeriodAt } from '@shared/pay-period.mjs';
import { getSettings } from '../services/settingsService';
import { getClassesAttentionCounts } from '../services/classesService';
import useConfirm from '../hooks/useConfirm';
import useWarnOnClose from '../hooks/useWarnOnClose';
import { colors } from '@shared/colors.mjs';

const ERROR_DISMISS_MS = 10000;
const SUCCESS_DISMISS_MS = 5000;

// Shell for the admin area: owns navigation (requestTabChange is the ONLY way
// the tab changes), the loaded settings, the page-level error/success notices
// and the datasets more than one tab reads. Each section's UI and its private
// state live in components/admin/*.
const AdminPanel = ({ user, onBack, onViewClientIntake }) => {
  const confirm = useConfirm();
  const { isMobile } = useAdminLayout();
  const [settings, setSettings] = useState(null);
  const [activeTab, setActiveTab] = useState('payroll');
  // Where Settings' Cancel returns to — the tab the admin was on before they
  // navigated to Settings (via the nav or a "configure this first" redirect).
  const [previousTab, setPreviousTab] = useState('payroll');
  // SettingsTab keeps its form drafts privately; it reports "has unsaved
  // edits" through this ref so the tab-change guard below can consult it.
  const settingsDirtyRef = useRef(false);
  // Same contract for AdminTutorsTab: true while a tutor's availability
  // editor has unsaved edits (the tab sets it from its dirtyTutorId).
  const tutorsDirtyRef = useRef(false);
  // The parts of the Website tab (hours, calendar, prices, summer) with
  // edits that haven't been saved.
  const websiteUnsavedRef = useRef(new Set());
  useWarnOnClose(() => settingsDirtyRef.current || tutorsDirtyRef.current || websiteUnsavedRef.current.size > 0);
  // Set when the settings read fails — the Settings tab must not render
  // (and so cannot save) the built-in defaults as if they were stored.
  const [settingsLoadFailed, setSettingsLoadFailed] = useState(false);

  // quickbooksOAuthCallback redirects the browser back here with a query
  // param after the owner approves (or denies) the consent screen — this is
  // a top-level navigation, not something the connect button's own
  // try/catch can observe. Read it once (initial state), then strip it from
  // the URL so a page refresh doesn't re-show the same message.
  const [quickbooksResult] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return { status: params.get('quickbooksConnected'), reason: params.get('reason') };
  });
  const [error, setError] = useState(() => (
    quickbooksResult.status === 'false'
      ? `Failed to connect to QuickBooks (${quickbooksResult.reason || 'unknown error'}).`
      : ''
  ));
  const [success, setSuccess] = useState(() => (
    quickbooksResult.status === 'true' ? 'QuickBooks connected successfully!' : ''
  ));

  const { employees, editingRates, setEditingRates, originalRates, reload: reloadRates } = useEmployeesAndRates({ onError: setError });
  const { allStudents, waiverFlags, reload: reloadStudents } = useStudentsData({ user, onError: setError });
  const { allAccounts, reload: reloadAccounts } = useAccountsData({ user, onError: setError });

  // Work waiting in the Classes section (online registrations to decide,
  // invoices that need attention), shown as a count on its nav entry.
  const [classAttention, setClassAttention] = useState({ registrations: 0, invoices: 0 });
  useEffect(() => {
    getClassesAttentionCounts(user)
      .then(setClassAttention)
      .catch((err) => console.error('Failed to load class attention counts:', err));
  }, [user]);
  const navBadges = { classes: classAttention.registrations + classAttention.invoices };

  const payPeriod = payPeriodAt(new Date(), settings);

  useEffect(() => {
    getSettings({ strict: true })
      .then(setSettings)
      .catch((err) => {
        console.error('Failed to load settings:', err);
        setSettingsLoadFailed(true);
        setError('Failed to load settings. Pay periods below use the defaults — refresh the page to try again.');
      });
  }, []);

  useEffect(() => {
    if (quickbooksResult.status !== null) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [quickbooksResult.status]);

  // Notices dismiss themselves (errors linger longer) and can be closed by hand.
  useEffect(() => {
    if (!success) return undefined;
    const timer = setTimeout(() => setSuccess(''), SUCCESS_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [success]);

  useEffect(() => {
    if (!error) return undefined;
    const timer = setTimeout(() => setError(''), ERROR_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [error]);

  // The nav stays live while the Settings tab is open (it's not a modal), so
  // every navigation — sidebar, mobile strip, Settings' Cancel and the
  // "configure this first" redirects — goes through this dirty-check instead
  // of silently discarding unsaved settings edits.
  const confirmDiscardSettings = useCallback(async () => (
    activeTab !== 'settings' || !settingsDirtyRef.current || confirm({
      title: 'Discard settings changes?',
      message: 'Discard these settings changes?',
      tone: 'discard',
    })
  ), [activeTab, confirm]);

  // Leaving the Tutors tab unmounts the availability editor with it.
  const confirmDiscardTutors = useCallback(async () => (
    activeTab !== 'tutors' || !tutorsDirtyRef.current || confirm({
      title: 'Discard availability changes?',
      message: 'You have unsaved tutor availability changes. Discard them?',
      tone: 'discard',
    })
  ), [activeTab, confirm]);

  const confirmDiscardWebsite = useCallback(async () => (
    activeTab !== 'website' || websiteUnsavedRef.current.size === 0 || confirm({
      title: 'Leave without saving?',
      message: `You changed the website ${[...websiteUnsavedRef.current].join(' and ')} but did not save. Leave anyway?`,
      confirmLabel: 'Leave without saving',
      tone: 'discard',
    })
  ), [activeTab, confirm]);

  const requestTabChange = useCallback(async (nextTab) => {
    if (nextTab === activeTab) return;
    if (!(await confirmDiscardSettings())) return;
    if (!(await confirmDiscardTutors())) return;
    if (!(await confirmDiscardWebsite())) return;
    if (nextTab === 'settings') setPreviousTab(activeTab);
    setActiveTab(nextTab);
  }, [activeTab, confirmDiscardSettings, confirmDiscardTutors, confirmDiscardWebsite]);

  // Leaving the admin area entirely (Back to dashboard / Client Intake)
  // unmounts AdminPanel, which drops unsaved settings drafts AND the unsaved
  // pay-rate edits held in useEmployeesAndRates (those survive tab switches,
  // so only leaving the panel loses them) — confirm both first.
  const requestLeave = useCallback((leave) => async () => {
    if (!(await confirmDiscardSettings())) return;
    if (!(await confirmDiscardTutors())) return;
    if (!(await confirmDiscardWebsite())) return;
    if (getChangedRateEntries(editingRates, originalRates).length > 0 && !(await confirm({
      title: 'Discard pay-rate changes?',
      message: 'You have unsaved pay-rate changes. Leave without saving them?',
      tone: 'discard',
    }))) {
      return;
    }
    leave();
  }, [confirmDiscardSettings, confirmDiscardTutors, confirmDiscardWebsite, confirm, editingRates, originalRates]);

  const handleBack = requestLeave(onBack);
  const handleViewClientIntake = onViewClientIntake ? requestLeave(onViewClientIntake) : undefined;

  const handleNeedSettings = (message) => {
    setError(message);
    requestTabChange('settings');
  };

  const activeSection = ADMIN_SECTIONS.find((section) => section.id === activeTab);

  return (
    <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', height: '100vh', overflow: 'hidden' }}>
      {isMobile ? (
        <AdminMobileNav activeTab={activeTab} onNavigate={requestTabChange} payPeriod={payPeriod} onBack={handleBack} badges={navBadges} />
      ) : (
        <AdminSidebar
          user={user}
          timezone={businessZone(settings)}
          activeTab={activeTab}
          onNavigate={requestTabChange}
          payPeriod={payPeriod}
          onBack={handleBack}
          onViewClientIntake={handleViewClientIntake}
          badges={navBadges}
        />
      )}

      <main style={{ flex: 1, backgroundColor: colors.panel, overflow: 'auto', minHeight: 0 }}>
        <div style={{ backgroundColor: 'white', borderBottom: `1px solid ${colors.line}`, padding: isMobile ? '12px 16px' : '16px 32px' }}>
          <h1 style={{ margin: 0, fontSize: isMobile ? textSize.heading : textSize.pageTitle, fontWeight: 700, color: colors.text }}>
            {activeSection?.title}
          </h1>
        </div>

        <div style={{ padding: isMobile ? '16px' : '24px 32px' }}>
          {/* Sticky within the scrolling main panel — lists here can run
              long, and an action taken on a row far down must not leave the
              admin unsure whether it worked because the notice scrolled away. */}
          {(error || success) && (
            <div style={{ position: 'sticky', top: '12px', zIndex: 20, marginBottom: '20px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {error && (
                <Notice tone="error" onDismiss={() => setError('')} style={{ boxShadow: shadow.raised }}>
                  {error}
                </Notice>
              )}
              {success && (
                <Notice tone="success" onDismiss={() => setSuccess('')} style={{ boxShadow: shadow.raised }}>
                  {success}
                </Notice>
              )}
            </div>
          )}

          {activeTab === 'payroll' && (
            <PayrollTab
              user={user}
              settings={settings}
              payPeriod={payPeriod}
              employees={employees}
              onNeedSettings={handleNeedSettings}
              onError={setError}
              onSuccess={setSuccess}
            />
          )}

          {activeTab === 'rates' && (
            <RatesTab
              user={user}
              employees={employees}
              editingRates={editingRates}
              setEditingRates={setEditingRates}
              originalRates={originalRates}
              reloadRates={reloadRates}
              onError={setError}
              onSuccess={setSuccess}
            />
          )}

          {activeTab === 'billing' && (
            <CustomerBilling
              ownerEmail={settings?.ownerEmail || ''}
              hasResendApiKey={Boolean(settings?.hasResendApiKey)}
              currentUser={user}
              timezone={businessZone(settings)}
              onError={setError}
              onSuccess={setSuccess}
            />
          )}

          {activeTab === 'students' && (
            <StudentsTab
              user={user}
              allStudents={allStudents}
              waiverFlags={waiverFlags}
              reloadStudents={reloadStudents}
              onError={setError}
              onSuccess={setSuccess}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountsTab
              user={user}
              allAccounts={allAccounts}
              reloadAccounts={reloadAccounts}
              onError={setError}
              onSuccess={setSuccess}
            />
          )}

          {activeTab === 'tutors' && (
            <AdminTutorsTab allAccounts={allAccounts} user={user} dirtyRef={tutorsDirtyRef} />
          )}

          {activeTab === 'rooms' && (
            <AdminRoomsTab
              user={user}
              isMobile={isMobile}
              timezone={businessZone(settings)}
            />
          )}

          {activeTab === 'classes' && (
            <Suspense fallback={<p role="status" style={{ color: colors.textMuted }}>Loading classes…</p>}>
              <AdminClassesTab
                user={user}
                allStudents={allStudents}
                allAccounts={allAccounts}
                initialCounts={classAttention}
                onOpenSettings={() => requestTabChange('settings')}
                onAttentionChange={setClassAttention}
                onError={setError}
                onSuccess={setSuccess}
              />
            </Suspense>
          )}

          {activeTab === 'website' && (
            <WebsiteTab user={user} unsavedRef={websiteUnsavedRef} onSuccess={setSuccess} />
          )}

          {activeTab === 'settings' && settingsLoadFailed && (
            <Notice tone="error">
              Settings could not be loaded, so they can't be edited right now. Refresh the page to try again.
            </Notice>
          )}

          {activeTab === 'settings' && !settingsLoadFailed && (
            <SettingsTab
              // Remount once when the settings first arrive so the form
              // drafts initialise from real values (opening the tab before
              // the load finishes would otherwise leave them blank).
              key={settings ? 'loaded' : 'pending'}
              user={user}
              settings={settings}
              onSettingsSaved={setSettings}
              onCancel={() => requestTabChange(previousTab)}
              dirtyRef={settingsDirtyRef}
              onError={setError}
              onSuccess={setSuccess}
            />
          )}
        </div>
      </main>
    </div>
  );
};

export default AdminPanel;
