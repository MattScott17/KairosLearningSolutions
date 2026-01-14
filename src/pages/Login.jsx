import { useState } from 'react';
import PINPad from '../components/PINPad';
import Button from '../components/Button';
import { loginWithPin } from '../services/authService';

const Login = ({ onLoginSuccess, onCreateAccount }) => {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handlePinEntry = async (pin) => {
    setLoading(true);
    setError('');

    try {
      const user = await loginWithPin(pin);
      onLoginSuccess(user);
    } catch (err) {
      setError(err.message || 'Invalid PIN');
      setTimeout(() => setError(''), 3000);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-500 to-blue-700 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-2xl p-8 w-full max-w-md">
        <div className="text-center mb-8">
          <h1 className="text-4xl font-bold text-blue-600 mb-2">
            Time Tracker
          </h1>
          <p className="text-gray-600">Tutoring & Teaching Center</p>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-center">
            {error}
          </div>
        )}

        <PINPad
          title="Enter Your PIN"
          onComplete={handlePinEntry}
        />

        {loading && (
          <div className="mt-4 text-center text-gray-600">
            Logging in...
          </div>
        )}

        <div className="mt-8 pt-6 border-t border-gray-200">
          <Button
            onClick={onCreateAccount}
            variant="outline"
            fullWidth
          >
            Create New Account
          </Button>
        </div>
      </div>
    </div>
  );
};

export default Login;
