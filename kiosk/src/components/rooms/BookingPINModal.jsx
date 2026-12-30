import { useEffect, useRef, useState } from 'react';
import Modal from '../Modal';
import PINPad from '../PINPad';
import { cancelRoomReservation, reserveRoomSlot } from '../../services/roomsService';
import { hourRangeText } from '@shared/format.mjs';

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
  const [success, setSuccess] = useState('');

  // This modal instance stays mounted across every room/hour selection (only
  // `isOpen` toggles, no remount). Without this, an in-flight request left
  // over from a closed/abandoned booking attempt could resolve after the
  // user has already opened a DIFFERENT booking and apply its result (an
  // error message, or onSuccess closing the floor plan) to that unrelated
  // flow. Bumping this on every open/close/target-change invalidates any
  // still-pending request from a prior open.
  const requestIdRef = useRef(0);
  const targetKey = `${isOpen}_${roomId}_${hour}_${mode}`;
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey);
  if (targetKey !== prevTargetKey) {
    setPrevTargetKey(targetKey);
    setSuccess('');
  }

  useEffect(() => {
    requestIdRef.current += 1;
  }, [targetKey]);

  const resetAndClose = () => {
    setError('');
    setLoading(false);
    setSuccess('');
    onClose();
  };

  const handleComplete = async (pin) => {
    const requestId = requestIdRef.current;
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

      if (requestIdRef.current !== requestId) return;
      setLoading(false);
      setError('');
      // Brief visible confirmation before closing — the employee otherwise
      // gets dropped straight back to the floor plan grid with no
      // acknowledgment the booking/cancellation actually went through.
      setSuccess(mode === 'book' ? 'Room booked!' : 'Booking cancelled.');
      setTimeout(() => {
        if (requestIdRef.current !== requestId) return;
        onSuccess();
      }, 700);
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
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
          {hourRangeText(hour)}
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

        {success ? (
          <div style={{
            padding: '20px 14px',
            backgroundColor: '#f0fdf4',
            color: '#166534',
            border: '1px solid #bbf7d0',
            borderRadius: '12px',
            fontSize: '16px',
            fontWeight: 600
          }}>
            ✓ {success}
          </div>
        ) : (
          <>
            <PINPad onComplete={handleComplete} variant="kiosk" disabled={loading} />

            {loading && (
              <div style={{ marginTop: '18px', color: '#6b7280', fontSize: '14px' }}>
                Processing...
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
};

export default BookingPINModal;
