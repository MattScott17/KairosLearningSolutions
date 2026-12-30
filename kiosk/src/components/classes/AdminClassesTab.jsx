import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Button from '../ui/Button';
import useAdminLayout from '../admin/useAdminLayout';
import { getCallableErrorInfo } from '../../services/callableErrors';
import { getClassBillingConfig, getClassesAttentionCounts, listClasses } from '../../services/classesService';
import { listRegistrationRequests } from '../../services/registrationRequestsService';
import ClassesPanel from './ClassesPanel';
import ClassRosterModal from './ClassRosterModal';
import ClassInvoicesPanel from './ClassInvoicesPanel';
import RegistrationRequestsPanel from './RegistrationRequestsPanel';
import { colors } from '@shared/colors.mjs';

const TABS = [
  { key: 'classes', label: 'Classes' },
  { key: 'registrations', label: 'Registrations' },
  { key: 'invoices', label: 'Invoices' }
];

const srOnlyStyle = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap'
};

const badgeStyle = (selected) => ({
  fontSize: '12px',
  fontWeight: 700,
  padding: '1px 8px',
  borderRadius: '999px',
  backgroundColor: selected ? 'rgba(255,255,255,0.25)' : colors.line,
  color: selected ? 'white' : colors.textBody
});

// The Classes section of the admin panel. Three in-page tabs (the same
// tablist pattern Client Intake uses) — Classes, Registrations (online
// requests waiting for a decision) and Invoices — so the whole domain is one
// nav entry. Panes stay mounted (display toggled) so filters and search
// survive a tab switch.
const AdminClassesTab = ({ user, allStudents, allAccounts, initialCounts, onOpenSettings, onAttentionChange, onError, onSuccess }) => {
  const { isMobile, btnSize } = useAdminLayout();
  const [activeTab, setActiveTab] = useState('classes');
  const [config, setConfig] = useState(null);
  const [classes, setClasses] = useState([]);
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [classesError, setClassesError] = useState('');
  const [requests, setRequests] = useState([]);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [requestsError, setRequestsError] = useState('');
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState('');
  const [counts, setCounts] = useState(initialCounts || { registrations: 0, invoices: 0 });
  const [refreshToken, setRefreshToken] = useState(0);
  const [rosterClassId, setRosterClassId] = useState(null);
  const tabRefs = useRef({});

  const tutors = useMemo(
    () => allAccounts.filter((account) => account.isTutor && account.isActive !== false),
    [allAccounts]
  );
  const students = useMemo(
    () => allStudents.map((student) => ({ id: student.id, name: student.name, isActive: student.isActive !== false })),
    [allStudents]
  );
  const rosterClass = classes.find((cls) => cls.id === rosterClassId) || null;

  const reloadConfig = useCallback(async () => {
    setConfigLoading(true);
    setConfigError('');
    try {
      setConfig(await getClassBillingConfig(user));
    } catch (error) {
      console.error('Failed to load class billing config:', error);
      const message = getCallableErrorInfo(error).message;
      setConfigError(message);
      onError(message);
    } finally {
      setConfigLoading(false);
    }
  }, [user, onError]);

  const reloadCounts = useCallback(async () => {
    try {
      const next = await getClassesAttentionCounts(user);
      setCounts(next);
      if (onAttentionChange) onAttentionChange(next);
    } catch (error) {
      console.error('Failed to load class attention counts:', error);
    }
  }, [user, onAttentionChange]);

  const reloadClasses = useCallback(async () => {
    setLoadingClasses(true);
    try {
      setClasses(await listClasses(user));
      setClassesError('');
    } catch (error) {
      console.error('Failed to load classes:', error);
      setClassesError(getCallableErrorInfo(error).message);
    } finally {
      setLoadingClasses(false);
    }
  }, [user]);

  const reloadRequests = useCallback(async () => {
    setLoadingRequests(true);
    try {
      setRequests(await listRegistrationRequests(user));
      setRequestsError('');
    } catch (error) {
      console.error('Failed to load registration requests:', error);
      setRequestsError(getCallableErrorInfo(error).message);
    } finally {
      setLoadingRequests(false);
    }
  }, [user]);

  useEffect(() => {
    // Initial fetches on mount: state is set after the awaits.
    reloadConfig();
    reloadClasses();
    reloadRequests();
    reloadCounts();
  }, [reloadConfig, reloadClasses, reloadRequests, reloadCounts]);

  // The invoicing switch lives in Settings, so re-read the config whenever
  // the Invoices tab is opened.
  useEffect(() => {
    if (activeTab === 'invoices') {
      reloadConfig();
      // Re-list invoices too: decisions made elsewhere change what's shown.
      setRefreshToken((token) => token + 1);
    }
  }, [activeTab, reloadConfig]);

  const handleRequestResolved = useCallback(async () => {
    setRefreshToken((token) => token + 1);
    await Promise.all([reloadRequests(), reloadClasses(), reloadCounts()]);
    // The resolved request's row (and the focus it held) is gone.
    if (tabRefs.current.registrations) tabRefs.current.registrations.focus();
  }, [reloadRequests, reloadClasses, reloadCounts]);

  const handleRosterChanged = useCallback(async () => {
    setRefreshToken((token) => token + 1);
    await Promise.all([reloadClasses(), reloadCounts()]);
  }, [reloadClasses, reloadCounts]);

  // Settings reads this hash on mount to scroll to and focus the card.
  const handleOpenSettings = () => {
    window.location.hash = 'classes-invoicing';
    if (onOpenSettings) onOpenSettings();
  };

  const tabBadge = (key) => {
    if (key === 'registrations' && counts.registrations > 0) return String(counts.registrations);
    if (key === 'invoices' && counts.invoices > 0) return String(counts.invoices);
    return null;
  };

  // ARIA tabs pattern: arrow keys / Home / End move focus and selection.
  const handleTabKeyDown = (e, index) => {
    let next = null;
    if (e.key === 'ArrowRight') next = (index + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next === null) return;
    e.preventDefault();
    const key = TABS[next].key;
    setActiveTab(key);
    const el = tabRefs.current[key];
    if (el) el.focus();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div role="tablist" aria-label="Class sections" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {TABS.map((tab, index) => {
          const selected = activeTab === tab.key;
          const badge = tabBadge(tab.key);
          return (
            <Button
              key={tab.key}
              id={`classes-tab-${tab.key}`}
              ref={(el) => { tabRefs.current[tab.key] = el; }}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              type="button"
              role="tab"
              variant={selected ? 'primary' : 'secondary'}
              size={btnSize}
              aria-selected={selected}
              aria-controls={`classes-panel-${tab.key}`}
              onClick={() => setActiveTab(tab.key)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
            >
              {tab.label}
              {badge && (
                <>
                  <span aria-hidden="true" style={badgeStyle(selected)}>{badge}</span>
                  <span style={srOnlyStyle}>{` ${badge} waiting`}</span>
                </>
              )}
            </Button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id="classes-panel-classes"
        aria-labelledby="classes-tab-classes"
        style={{ display: activeTab === 'classes' ? 'block' : 'none' }}
      >
        <ClassesPanel
          user={user}
          classes={classes}
          loading={loadingClasses}
          loadError={classesError}
          config={config}
          configLoading={configLoading}
          tutors={tutors}
          isMobile={isMobile}
          btnSize={btnSize}
          onReload={reloadClasses}
          onRetryConfig={reloadConfig}
          onOpenRoster={(cls) => setRosterClassId(cls.id)}
          onError={onError}
          onSuccess={onSuccess}
        />
      </div>

      <div
        role="tabpanel"
        id="classes-panel-registrations"
        aria-labelledby="classes-tab-registrations"
        style={{ display: activeTab === 'registrations' ? 'block' : 'none' }}
      >
        <RegistrationRequestsPanel
          user={user}
          requests={requests}
          loading={loadingRequests}
          loadError={requestsError}
          isMobile={isMobile}
          btnSize={btnSize}
          onReload={reloadRequests}
          onResolved={handleRequestResolved}
          onError={onError}
          onSuccess={onSuccess}
        />
      </div>

      <div
        role="tabpanel"
        id="classes-panel-invoices"
        aria-labelledby="classes-tab-invoices"
        style={{ display: activeTab === 'invoices' ? 'block' : 'none' }}
      >
        <ClassInvoicesPanel
          user={user}
          config={config}
          configLoading={configLoading}
          configError={configError}
          refreshToken={refreshToken}
          isMobile={isMobile}
          btnSize={btnSize}
          onConfigChanged={reloadConfig}
          onOpenSettings={handleOpenSettings}
          onCountsChanged={reloadCounts}
          onError={onError}
          onSuccess={onSuccess}
        />
      </div>

      {rosterClass && (
        <ClassRosterModal
          isOpen
          onClose={() => setRosterClassId(null)}
          user={user}
          classSummary={rosterClass}
          students={students}
          isMobile={isMobile}
          onChanged={handleRosterChanged}
          onError={onError}
          onSuccess={onSuccess}
        />
      )}
    </div>
  );
};

export default AdminClassesTab;
