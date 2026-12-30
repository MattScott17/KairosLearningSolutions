import { useEffect, useState, lazy, Suspense } from 'react';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import KairosLogo from './components/KairosLogo';
import { logout, restoreSession, subscribeToAuthState } from './services/authService';
import { colors } from '@shared/colors.mjs';

// Lazy-loaded: none of these are needed for the everyday kiosk clock-in/out
// path (Login + Dashboard above), so keeping them out of the initial bundle
// means that path doesn't pay for react-big-calendar (Schedule) or
// jsPDF/html2canvas (AdminPanel's billing/payroll PDF export, pulled in
// transitively via customerEmailService/resendService) on first load.
// SignWaiver/AddPaymentMethod get the same benefit for a different reason:
// they're reached directly via an emailed link, never through the app's own
// navigation, so a parent opening one had no reason to download the admin
// panel or calendar code at all.
const CreateAccount = lazy(() => import('./pages/CreateAccount'));
const AdminPanel = lazy(() => import('./pages/AdminPanel'));
const ClientIntake = lazy(() => import('./pages/ClientIntake'));
const Schedule = lazy(() => import('./pages/Schedule'));
const SignWaiver = lazy(() => import('./pages/SignWaiver'));
const AddPaymentMethod = lazy(() => import('./pages/AddPaymentMethod'));
const RegisterForClass = lazy(() => import('./pages/RegisterForClass'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const TermsOfService = lazy(() => import('./pages/TermsOfService'));
const ParentPortal = lazy(() => import('./pages/ParentPortal'));

const LoadingFallback = ({ label = 'Loading' }) => (
  <div
    role="status"
    aria-live="polite"
    style={{
      minHeight: '100vh',
      backgroundColor: colors.panel,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '24px'
    }}
  >
    <KairosLogo size="lg" />
    <div
      aria-hidden="true"
      style={{
        width: '36px',
        height: '36px',
        borderRadius: '50%',
        border: `4px solid ${colors.brandBorder}`,
        borderTopColor: colors.brand,
        animation: 'kiosk-spin 0.8s linear infinite'
      }}
    />
    <span style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>{label}</span>
    <style>{`@keyframes kiosk-spin { to { transform: rotate(360deg); } }`}</style>
  </div>
);

const getSessionNotice = (reason) => {
  switch (reason) {
    case 'signed_in_elsewhere':
      return 'This account was opened on another device, so this screen was signed out.';
    case 'account_inactive':
      return 'This account is inactive. Please see an admin.';
    case 'kiosk_auto_sign_out':
      return 'This screen returned to the PIN page automatically. Your time entry stays active until you clock out.';
    case 'manual_sign_out':
      return '';
    default:
      return 'Your session ended. Please enter your PIN again.';
  }
};

// Public, unauthenticated route — checked once, at module load, before
// React even renders the normal App component below. This page has no
// currentUser, no login, no relationship to the session/PIN state machine;
// it's reached by a parent clicking an emailed link, not by navigating the
// app, so it must never depend on any of that machinery running first.
const isSignWaiverRoute = window.location.pathname === '/sign-waiver';
const isAddPaymentMethodRoute = window.location.pathname === '/add-payment-method';
const isRegisterRoute = window.location.pathname === '/register';
const isPrivacyPolicyRoute = window.location.pathname === '/privacy-policy';
const isTermsOfServiceRoute = window.location.pathname === '/terms';
// The parent portal stays off until a deploy sets VITE_PARENT_PORTAL_ENABLED
// to 'true'. While off, /portal just shows the normal staff app.
const isParentPortalRoute = window.location.pathname === '/portal'
  && import.meta.env.VITE_PARENT_PORTAL_ENABLED === 'true';

function App() {
  if (isSignWaiverRoute) {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <SignWaiver />
      </Suspense>
    );
  }
  if (isAddPaymentMethodRoute) {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <AddPaymentMethod />
      </Suspense>
    );
  }
  if (isRegisterRoute) {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <RegisterForClass />
      </Suspense>
    );
  }
  if (isPrivacyPolicyRoute) {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <PrivacyPolicy />
      </Suspense>
    );
  }
  if (isParentPortalRoute) {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <ParentPortal />
      </Suspense>
    );
  }
  if (isTermsOfServiceRoute) {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <TermsOfService />
      </Suspense>
    );
  }

  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const [currentUser, setCurrentUser] = useState(null);
  const [currentView, setCurrentView] = useState('login');
  const [loading, setLoading] = useState(true);
  const [transitioning, setTransitioning] = useState(false);
  const [sessionNotice, setSessionNotice] = useState('');

  useEffect(() => {
    let mounted = true;

    const loadSession = async () => {
      const user = await restoreSession();
      if (!mounted) return;

      if (user) {
        setCurrentUser(user);
        setCurrentView('dashboard');
      } else {
        setCurrentUser(null);
        setCurrentView('login');
      }

      setLoading(false);
    };

    loadSession();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!currentUser?.id) return undefined;

    return subscribeToAuthState(currentUser.id, ({ status, user, reason }) => {
      if (status === 'active' && user) {
        if ((currentView === 'admin' || currentView === 'clientIntake') && user.role !== 'owner') {
          setCurrentView('dashboard');
        }
        setCurrentUser((previous) => {
          if (
            previous &&
            previous.id === user.id &&
            previous.role === user.role &&
            previous.name === user.name &&
            previous.isActive === user.isActive &&
            // Tutor nav (Availability) follows isTutor — an owner can grant
            // or revoke it while this user is signed in.
            previous.isTutor === user.isTutor
          ) {
            return previous;
          }

          return user;
        });
        return;
      }

      setSessionNotice(getSessionNotice(reason));
      setCurrentUser(null);
      setCurrentView('login');
      logout(null, { remote: false });
    });
  }, [currentUser?.id, currentView]);

  const handleLoginSuccess = (user) => {
    setSessionNotice('');
    setCurrentUser(user);
    setCurrentView('dashboard');
  };

  const handleCreateAccountClick = () => {
    setSessionNotice('');
    setCurrentView('create');
  };

  const handleCreateAccountSuccess = (user) => {
    setSessionNotice('');
    setCurrentUser(user);
    setCurrentView('dashboard');
  };

  const handleCreateAccountCancel = () => {
    setCurrentView('login');
  };

  const handleLogout = async (reason = 'manual_sign_out') => {
    await logout(currentUser?.id, { reason });
    setCurrentUser(null);
    setSessionNotice(reason === 'manual_sign_out' ? '' : getSessionNotice(reason));
    setTransitioning(true);
    setTimeout(() => {
      setCurrentView('login');
      setTransitioning(false);
    }, 150);
  };

  const handleViewAdmin = () => {
    setCurrentView('admin');
  };

  const handleViewClientIntake = () => {
    setCurrentView('clientIntake');
  };

  const handleViewSchedule = () => {
    setCurrentView('schedule');
  };

  const handleBackToDashboard = () => {
    setCurrentView('dashboard');
  };

  if (loading || transitioning) {
    return <LoadingFallback />;
  }

  return (
    <Suspense fallback={<LoadingFallback />}>
      <div className="app">
        {currentView === 'login' && (
          <Login
            onLoginSuccess={handleLoginSuccess}
            onCreateAccount={handleCreateAccountClick}
            sessionNotice={sessionNotice}
          />
        )}

        {currentView === 'create' && (
          <CreateAccount
            onSuccess={handleCreateAccountSuccess}
            onCancel={handleCreateAccountCancel}
          />
        )}

        {currentView === 'dashboard' && currentUser && (
          <Dashboard
            user={currentUser}
            onLogout={handleLogout}
            onViewAdmin={handleViewAdmin}
            onViewClientIntake={handleViewClientIntake}
            onViewSchedule={handleViewSchedule}
          />
        )}

        {currentView === 'admin' && currentUser && (
          <AdminPanel
            user={currentUser}
            onBack={handleBackToDashboard}
            onViewClientIntake={handleViewClientIntake}
          />
        )}

        {currentView === 'clientIntake' && currentUser && (
          <ClientIntake
            user={currentUser}
            onBack={handleBackToDashboard}
          />
        )}

        {currentView === 'schedule' && currentUser && (
          <Schedule
            user={currentUser}
            onBack={handleBackToDashboard}
          />
        )}
      </div>
    </Suspense>
  );
}

export default App;
