import { useState, useEffect } from 'react';
import Login from './pages/Login';
import CreateAccount from './pages/CreateAccount';
import Dashboard from './pages/Dashboard';
import AdminPanel from './pages/AdminPanel';
import { getCurrentUser, logout } from './services/authService';

function App() {
  const [currentUser, setCurrentUser] = useState(null);
  const [currentView, setCurrentView] = useState('login'); // 'login', 'create', 'dashboard', 'admin'
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Check if user is already logged in
    const user = getCurrentUser();
    if (user) {
      setCurrentUser(user);
      setCurrentView('dashboard');
    }
    setLoading(false);
  }, []);

  const handleLoginSuccess = (user) => {
    setCurrentUser(user);
    setCurrentView('dashboard');
  };

  const handleCreateAccountClick = () => {
    setCurrentView('create');
  };

  const handleCreateAccountSuccess = (user) => {
    setCurrentUser(user);
    setCurrentView('dashboard');
  };

  const handleCreateAccountCancel = () => {
    setCurrentView('login');
  };

  const handleLogout = () => {
    logout();
    setCurrentUser(null);
    setCurrentView('login');
  };

  const handleViewAdmin = () => {
    setCurrentView('admin');
  };

  const handleBackToDashboard = () => {
    setCurrentView('dashboard');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center">
        <div className="text-2xl text-gray-600">Loading...</div>
      </div>
    );
  }

  return (
    <div className="app">
      {currentView === 'login' && (
        <Login
          onLoginSuccess={handleLoginSuccess}
          onCreateAccount={handleCreateAccountClick}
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
        />
      )}

      {currentView === 'admin' && currentUser && (
        <AdminPanel
          user={currentUser}
          onBack={handleBackToDashboard}
        />
      )}
    </div>
  );
}

export default App;
