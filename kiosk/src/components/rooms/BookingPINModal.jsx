import { textSize, radius } from '../../styles/scale';
import { useEffect, useRef, useState } from 'react';
import Modal from '../Modal';
import PINPad from '../PINPad';
import { cancelRoomReservation, reserveRoomSlot } from '../../services/roomsService';
import { hourRangeText } from '@shared/format.mjs';
import { colors } from '@shared/colors.mjs';
import { errorText } from '../../services/callableErrors';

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
      setError(errorText(err, 'Unable to complete that action.'));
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
        <div style={{ fontSize: textSize.title, fontWeight: 700, color: colors.text }}>
          {roomLabel}
        </div>
        <div style={{ marginTop: '8px', color: colors.textSoft, fontSize: textSize.roomy }}>
          {hourRangeText(hour)}
        </div>

        <div style={{
          marginTop: '18px',
          marginBottom: '24px',
          padding: '14px 16px',
          borderRadius: radius.card,
          backgroundColor: mode === 'book' ? colors.successTint : colors.dangerTint,
          color: mode === 'book' ? colors.success : colors.danger,
          fontSize: textSize.body,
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
            backgroundColor: colors.dangerTint,
            color: colors.danger,
            border: `1px solid ${colors.dangerBorder}`,
            borderRadius: radius.card,
            fontSize: textSize.body
          }}>
            {error}
          </div>
        )}

        {success ? (
          <div style={{
            padding: '20px 14px',
            backgroundColor: colors.successTint,
            color: colors.success,
            border: `1px solid ${colors.successBorder}`,
            borderRadius: radius.card,
            fontSize: textSize.input,
            fontWeight: 600
          }}>
            ✓ {success}
          </div>
        ) : (
          <>
            <PINPad onComplete={handleComplete} disabled={loading} />

            {loading && (
              <div style={{ marginTop: '18px', color: colors.textSoft, fontSize: textSize.body }}>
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
