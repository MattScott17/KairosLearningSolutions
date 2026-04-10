import { useState } from 'react';
import Modal from '../Modal';
import PINPad from '../PINPad';
import { cancelRoomReservation, formatHourLabel, reserveRoomSlot } from '../../services/roomsService';

const BookingPINModal = ({
  isOpen,
  onClose,
  roomId,
  roomLabel,
  hour,
  date,
  mode,
  existingBooking,
  onSuccess
}) => {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const resetAndClose = () => {
    setError('');
    setLoading(false);
    onClose();
  };

  const handleComplete = async (pin) => {
    setLoading(true);
    setError('');

    try {
      if (mode === 'book') {
        await reserveRoomSlot({
          roomId,
          date,
          startHour: hour,
          pin
        });
      } else {
        await cancelRoomReservation({
          bookingId: existingBooking?.bookingId || existingBooking?.id,
          pin
        });
      }

      setLoading(false);
      setError('');
      onSuccess();
    } catch (err) {
      setLoading(false);
      setError(err.message || 'Unable to complete that action.');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={resetAndClose}
      title={mode === 'book' ? 'Confirm Booking' : 'Cancel Booking'}
      size="md"
    >
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: '20px', fontWeight: 700, color: '#111827' }}>
          {roomLabel}
        </div>
        <div style={{ marginTop: '8px', color: '#6b7280', fontSize: '15px' }}>
          {formatHourLabel(hour)}
        </div>

        <div style={{
          marginTop: '18px',
          marginBottom: '24px',
          padding: '14px 16px',
          borderRadius: '14px',
          backgroundColor: mode === 'book' ? '#f0fdf4' : '#fef2f2',
          color: mode === 'book' ? '#166534' : '#b91c1c',
          fontSize: '14px',
          lineHeight: 1.5
        }}>
          {mode === 'book'
            ? 'Enter your employee PIN to reserve this room for one hour.'
            : `Enter your PIN to cancel this booking${existingBooking?.employeeName ? ` by ${existingBooking.employeeName}` : ''}.`}
        </div>

        {error && (
          <div style={{
            marginBottom: '20px',
            padding: '12px 14px',
            backgroundColor: '#fef2f2',
            color: '#b91c1c',
            border: '1px solid #fecaca',
            borderRadius: '12px',
            fontSize: '14px'
          }}>
            {error}
          </div>
        )}

        <PINPad onComplete={handleComplete} variant="kiosk" />

        {loading && (
          <div style={{ marginTop: '18px', color: '#6b7280', fontSize: '14px' }}>
            Processing...
          </div>
        )}
      </div>
    </Modal>
  );
};

export default BookingPINModal;
