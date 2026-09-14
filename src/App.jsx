import { useEffect, useState } from 'react';
import Login from './pages/Login';
import CreateAccount from './pages/CreateAccount';
import Dashboard from './pages/Dashboard';
import AdminPanel from './pages/AdminPanel';
import ClientIntake from './pages/ClientIntake';
import Schedule from './pages/Schedule';
import SignWaiver from './pages/SignWaiver';
import AddPaymentMethod from './pages/AddPaymentMethod';
import { logout, restoreSession, subscribeToAuthState } from './services/authService';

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

function App() {
  if (isSignWaiverRoute) {
    return <SignWaiver />;
  }
  if (isAddPaymentMethodRoute) {
    return <AddPaymentMethod />;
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
            previous.isActive === user.isActive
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
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center">
        <div className="text-2xl text-gray-600">{transitioning ? '' : 'Loading...'}</div>
      </div>
    );
  }

  return (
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
  );
}

export default App;
