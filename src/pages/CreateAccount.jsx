import { useState } from 'react';
import PINPad from '../components/PINPad';
import Button from '../components/Button';
import { createAccount } from '../services/authService';

const CreateAccount = ({ onSuccess, onCancel }) => {
  const [step, setStep] = useState('name'); // 'name', 'pin', 'confirm'
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleNameSubmit = (e) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Please enter a valid name');
      return;
    }
    setError('');
    setStep('pin');
  };

  const handlePinEntry = (enteredPin) => {
    setPin(enteredPin);
    setStep('confirm');
  };

  const handlePinConfirm = async (confirmedPin) => {
    if (pin !== confirmedPin) {
      setError('PINs do not match. Please try again.');
      setPin('');
      setStep('pin');
      return;
    }

    // Create account
    setLoading(true);
    try {
      const user = await createAccount(name, pin);
      onSuccess(user);
    } catch (err) {
      setError(err.message || 'Failed to create account');
      setPin('');
      setStep('pin');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-lg p-8 w-full max-w-md">
        <h1 className="text-3xl font-bold text-center mb-8 text-blue-600">
          Create Account
        </h1>

        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700">
            {error}
          </div>
        )}

        {step === 'name' && (
          <form onSubmit={handleNameSubmit}>
            <div className="mb-6">
              <label className="block text-lg font-semibold mb-2 text-gray-700">
                Full Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-4 py-3 text-lg border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                placeholder="Enter your name"
                autoFocus
              />
            </div>

            <div className="flex gap-4">
              <Button
                type="button"
                onClick={onCancel}
                variant="outline"
                fullWidth
              >
                Cancel
              </Button>
              <Button type="submit" fullWidth>
                Next
              </Button>
            </div>
          </form>
        )}

        {step === 'pin' && (
          <div>
            <PINPad
              title="Create 4-Digit PIN"
              onComplete={handlePinEntry}
            />
            <div className="mt-6">
              <Button
                onClick={() => setStep('name')}
                variant="outline"
                fullWidth
              >
                Back
              </Button>
            </div>
          </div>
        )}

        {step === 'confirm' && (
          <div>
            <PINPad
              title="Confirm Your PIN"
              onComplete={handlePinConfirm}
            />
            <div className="mt-6">
              <Button
                onClick={() => {
                  setPin('');
                  setStep('pin');
                }}
                variant="outline"
                fullWidth
                disabled={loading}
              >
                Back
              </Button>
            </div>
          </div>
        )}

        {loading && (
          <div className="mt-4 text-center text-gray-600">
            Creating account...
          </div>
        )}
      </div>
    </div>
  );
};

export default CreateAccount;
