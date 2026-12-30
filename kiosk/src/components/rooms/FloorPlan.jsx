import { useEffect, useMemo, useState } from 'react';
import BookingPINModal from './BookingPINModal';
import RoomDetailModal from './RoomDetailModal';
import { ROOMS } from '@shared/rooms.mjs';
import { getRoomStatus } from '../../services/roomsService';
import { colors } from '@shared/colors.mjs';

const roomLookup = Object.fromEntries(ROOMS.map((room) => [room.id, room]));

const statusColors = {
  green: colors.brand,
  red: colors.danger,
  grey: colors.textFaint,
  neutral: colors.line
};

// Text/icon fallback for room status so it isn't conveyed by color alone
// (colorblind users, black-and-white printouts, etc.).
const statusLabels = {
  green: 'Free now',
  red: 'In use',
  grey: 'Closed',
  neutral: ''
};

const statusGlyphs = {
  green: '✓',
  red: '✕',
  grey: '',
  neutral: ''
};

const roomBoxStyle = (backgroundColor, clickable) => ({
  backgroundColor,
  color: backgroundColor === colors.line ? colors.textBody : 'white',
  borderRadius: '0',
  width: '100%',
  height: '100%',
  padding: '12px',
  border: `6px solid ${colors.text}`,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  textAlign: 'center',
  fontWeight: 700,
  fontSize: 'clamp(10px, 1.45vw, 15px)',
  lineHeight: 1.3,
  cursor: clickable ? 'pointer' : 'default',
  boxShadow: clickable ? '0 8px 20px rgba(0,0,0,0.08)' : 'none',
  boxSizing: 'border-box'
});

const FloorPlan = ({ bookings, blocks, todayDate, timezone, onBack, backLabel = 'Back' }) => {
  const [selectedRoomId, setSelectedRoomId] = useState(null);
  const [bookingRequest, setBookingRequest] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setTick((value) => value + 1);
    }, 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  const selectedRoom = selectedRoomId ? roomLookup[selectedRoomId] : null;

  const roomStatuses = useMemo(() => {
    const statuses = {};
    ROOMS.forEach((room) => {
      statuses[room.id] = getRoomStatus(room.id, bookings, blocks, todayDate, timezone);
    });
    return statuses;
    // tick isn't read here but forces a recompute every minute, since
    // getRoomStatus reads the wall clock internally (green/red/grey can
    // flip with no prop change at all).
  }, [bookings, blocks, todayDate, timezone, tick]);

  const openRoom = (roomId) => {
    const room = roomLookup[roomId];
    const status = roomStatuses[roomId];
    if (!room?.bookable || !['green', 'red'].includes(status)) return;
    setSelectedRoomId(roomId);
  };

  const handleHourSelect = (hour, hourStatus) => {
    if (hourStatus.status === 'free') {
      setBookingRequest({
        mode: 'book',
        hour,
        existingBooking: null
      });
      return;
    }

    if (hourStatus.status === 'booked') {
      setBookingRequest({
        mode: 'cancel',
        hour,
        existingBooking: {
          bookingId: hourStatus.bookingId,
          employeeId: hourStatus.booking?.employeeId,
          employeeName: hourStatus.employeeName
        }
      });
    }
  };

  const renderRoom = (roomId, extraStyle = {}) => {
    const room = roomLookup[roomId];
    const status = roomStatuses[roomId];
    const color = statusColors[status] || statusColors.neutral;
    const clickable = room.bookable && ['green', 'red'].includes(status);
    const statusLabel = room.bookable ? statusLabels[status] : '';
    const statusGlyph = room.bookable ? statusGlyphs[status] : '';

    return (
      <button
        type="button"
        onClick={() => openRoom(roomId)}
        disabled={!clickable}
        aria-label={statusLabel ? `${room.label} — ${statusLabel}` : room.label}
        style={{
          ...roomBoxStyle(color, clickable),
          ...extraStyle
        }}
      >
        <div>
          <div>{room.label}</div>
          {statusGlyph && (
            <div aria-hidden="true" style={{ fontSize: '0.9em', fontWeight: 400, marginTop: '2px' }}>
              {statusGlyph} {statusLabel}
            </div>
          )}
        </div>
      </button>
    );
  };

  return (
    <>
      <div style={{
        width: '100%',
        height: '100%',
        maxWidth: '1100px',
        margin: '0 auto',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0
      }}>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          marginBottom: '16px',
          flexWrap: 'wrap'
        }}>
          <div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: colors.text }}>Room Availability</div>
            <div style={{ marginTop: '4px', color: colors.textSoft, fontSize: '14px' }}>
              Green means free now, red means in use now, grey means no more open hours today.
            </div>
          </div>

          <button
            type="button"
            onClick={onBack}
            style={{
              padding: '10px 14px',
              borderRadius: '10px',
              border: `1px solid ${colors.border}`,
              backgroundColor: 'white',
              color: colors.textBody,
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            {backLabel}
          </button>
        </div>

        <div style={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'flex-start'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '24px',
            padding: '16px',
            boxShadow: '0 10px 30px rgba(0,0,0,0.08)',
            width: 'min(100%, calc((100vh - 180px) * 0.6595))'
          }}>
            <div style={{
              position: 'relative',
              width: '100%',
              aspectRatio: '492 / 746',
              backgroundColor: 'white',
              overflow: 'hidden'
            }}>
              <div style={{
                position: 'absolute',
                inset: 0
              }}>
                <div style={{ position: 'absolute', left: '0%', top: '0%', width: '100%', height: '26%' }}>
                  {renderRoom('big')}
                </div>

                <div style={{ position: 'absolute', left: '0%', top: '26%', width: '49.6%', height: '11.8%' }}>
                  {renderRoom('room5')}
                </div>
                <div style={{ position: 'absolute', left: '0%', top: '37.8%', width: '49.6%', height: '10%' }}>
                  {renderRoom('room4')}
                </div>
                <div style={{ position: 'absolute', left: '0%', top: '47.8%', width: '49.6%', height: '10.2%' }}>
                  {renderRoom('room3')}
                </div>
                <div style={{ position: 'absolute', left: '0%', top: '58%', width: '49.6%', height: '10.5%' }}>
                  {renderRoom('room2')}
                </div>
                <div style={{ position: 'absolute', left: '0%', top: '68.5%', width: '49.6%', height: '11.8%' }}>
                  {renderRoom('room1')}
                </div>

                <div style={{
                  position: 'absolute',
                  left: '49.6%',
                  top: '26%',
                  width: '20.4%',
                  height: '54.3%',
                  borderLeft: `6px solid ${colors.text}`,
                  boxSizing: 'border-box',
                  backgroundColor: 'white'
                }} />

                <div style={{ position: 'absolute', left: '69.3%', top: '26%', width: '30.7%', height: '7.2%' }}>
                  {renderRoom('room6')}
                </div>
                <div style={{ position: 'absolute', left: '69.3%', top: '33.2%', width: '30.7%', height: '15.7%' }}>
                  {renderRoom('office')}
                </div>
                <div style={{ position: 'absolute', left: '69.3%', top: '48.9%', width: '30.7%', height: '8.8%' }}>
                  {renderRoom('bath1')}
                </div>
                <div style={{ position: 'absolute', left: '69.3%', top: '57.7%', width: '30.7%', height: '7.3%' }}>
                  {renderRoom('bath2')}
                </div>

                <div style={{ position: 'absolute', left: '0%', top: '80.3%', width: '100%', height: '19.7%' }}>
                  {renderRoom('front')}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <RoomDetailModal
        isOpen={Boolean(selectedRoom)}
        onClose={() => {
          setSelectedRoomId(null);
          setBookingRequest(null);
        }}
        roomId={selectedRoom?.id}
        roomLabel={selectedRoom?.label}
        bookings={bookings}
        blocks={blocks}
        todayDate={todayDate}
        timezone={timezone}
        onHourSelect={handleHourSelect}
      />

      <BookingPINModal
        isOpen={Boolean(selectedRoom && bookingRequest)}
        onClose={() => setBookingRequest(null)}
        roomId={selectedRoom?.id}
        roomLabel={selectedRoom?.label}
        hour={bookingRequest?.hour}
        date={todayDate}
        mode={bookingRequest?.mode}
        existingBooking={bookingRequest?.existingBooking}
        onSuccess={() => {
          setBookingRequest(null);
          setSelectedRoomId(null);
        }}
      />
    </>
  );
};

export default FloorPlan;
