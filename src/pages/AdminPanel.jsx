import { useState, useEffect, useCallback, useRef } from 'react';
import CustomerBilling from '../components/CustomerBilling';
import AdminRoomsTab from '../components/rooms/AdminRoomsTab';
import AdminTutorsTab from '../components/tutors/AdminTutorsTab';
import Notice from '../components/ui/Notice';
import AdminSidebar from '../components/admin/AdminSidebar';
import AdminMobileNav from '../components/admin/AdminMobileNav';
import PayrollTab from '../components/admin/PayrollTab';
import RatesTab from '../components/admin/RatesTab';
import StudentsTab from '../components/admin/StudentsTab';
import AccountsTab from '../components/admin/AccountsTab';
import SettingsTab from '../components/admin/SettingsTab';
import { ADMIN_SECTIONS } from '../components/admin/adminSections';
import { primaryButtonStyle, secondaryButtonStyle } from '../components/admin/adminStyles';
import { useEmployeesAndRates, useStudentsData, useAccountsData } from '../components/admin/useAdminData';
import useAdminLayout from '../components/admin/useAdminLayout';
import { getCurrentPayPeriod } from '../services/timeEntriesService';
import { getSettings } from '../services/settingsService';
import useConfirm from '../hooks/useConfirm';
import { cardStyle, inputStyle } from '../styles/common';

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
  const { allAccounts, reload: reloadAccounts } = useAccountsData();

  const payPeriod = getCurrentPayPeriod(settings?.payPeriodStartDate || null, settings?.payPeriodLengthDays || null, settings?.timezone);

  useEffect(() => {
    getSettings()
      .then(setSettings)
      .catch((err) => console.error('Failed to load settings:', err));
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
  const requestTabChange = useCallback(async (nextTab) => {
    if (nextTab === activeTab) return;
    if (activeTab === 'settings' && settingsDirtyRef.current && !(await confirm({
      title: 'Discard settings changes?',
      message: 'Discard these settings changes?',
      tone: 'discard',
    }))) {
      return;
    }
    if (nextTab === 'settings') setPreviousTab(activeTab);
    setActiveTab(nextTab);
  }, [activeTab, confirm]);

  const handleNeedSettings = (message) => {
    setError(message);
    requestTabChange('settings');
  };

  const activeSection = ADMIN_SECTIONS.find((section) => section.id === activeTab);

  return (
    <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', height: '100vh', overflow: 'hidden' }}>
      {isMobile ? (
        <AdminMobileNav activeTab={activeTab} onNavigate={requestTabChange} payPeriod={payPeriod} onBack={onBack} />
      ) : (
        <AdminSidebar
          user={user}
          activeTab={activeTab}
          onNavigate={requestTabChange}
          payPeriod={payPeriod}
          onBack={onBack}
          onViewClientIntake={onViewClientIntake}
        />
      )}

      <main style={{ flex: 1, backgroundColor: '#f9fafb', overflow: 'auto', minHeight: 0 }}>
        <div style={{ backgroundColor: 'white', borderBottom: '1px solid #e5e7eb', padding: isMobile ? '12px 16px' : '16px 32px' }}>
          <h1 style={{ margin: 0, fontSize: isMobile ? '18px' : '22px', fontWeight: 700, color: '#111827' }}>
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
                <Notice tone="error" onDismiss={() => setError('')} style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}>
                  {error}
                </Notice>
              )}
              {success && (
                <Notice tone="success" onDismiss={() => setSuccess('')} style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}>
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
              timezone={settings?.timezone}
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
            <AdminTutorsTab allAccounts={allAccounts} user={user} />
          )}

          {activeTab === 'rooms' && (
            <AdminRoomsTab
              user={user}
              isMobile={isMobile}
              cardStyle={cardStyle}
              inputStyle={inputStyle}
              primaryButtonStyle={primaryButtonStyle}
              secondaryButtonStyle={secondaryButtonStyle}
              timezone={settings?.timezone || 'America/New_York'}
            />
          )}

          {activeTab === 'settings' && (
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
