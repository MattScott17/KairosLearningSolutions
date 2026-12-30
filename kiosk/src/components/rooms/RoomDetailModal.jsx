import Modal from '../Modal';
import {
  getHourStatus
} from '../../services/roomsService';
import { OPERATING_HOURS } from '@shared/rooms.mjs';
import { hourRangeText } from '@shared/format.mjs';
import { colors } from '@shared/colors.mjs';

const statusPillStyles = {
  free: { backgroundColor: colors.successTint, color: colors.success, border: `1px solid ${colors.successBorder}` },
  booked: { backgroundColor: colors.dangerTint, color: colors.danger, border: `1px solid ${colors.dangerBorder}` },
  blocked: { backgroundColor: colors.page, color: colors.textMuted, border: `1px solid ${colors.border}` },
  past: { backgroundColor: colors.panel, color: colors.textSoft, border: `1px solid ${colors.line}` }
};

const RoomDetailModal = ({
  isOpen,
  onClose,
  roomId,
  roomLabel,
  bookings,
  blocks,
  todayDate,
  timezone,
  onHourSelect
}) => {
  const hours = [];
  for (let hour = OPERATING_HOURS.start; hour < OPERATING_HOURS.end; hour += 1) {
    hours.push(hour);
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={roomLabel} size="lg">
      <div style={{ marginBottom: '16px', color: colors.textSoft, fontSize: '14px' }}>
        Tap a free hour to reserve it. Tap your booked hour to cancel it with your PIN.
      </div>

      <div style={{ display: 'grid', gap: '10px' }}>
        {hours.map((hour) => {
          const hourStatus = getHourStatus(roomId, hour, bookings, blocks, todayDate, timezone);
          const isInteractive = hourStatus.status === 'free' || hourStatus.status === 'booked';
          const statusLabel = (() => {
            if (hourStatus.status === 'free') return 'Free';
            if (hourStatus.status === 'booked') return `Booked by ${hourStatus.employeeName || 'a tutor'}`;
            if (hourStatus.status === 'blocked') return `Blocked${hourStatus.reason ? `: ${hourStatus.reason}` : ''}`;
            return 'Past';
          })();

          return (
            <button
              key={hour}
              type="button"
              disabled={!isInteractive}
              onClick={() => onHourSelect(hour, hourStatus)}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                width: '100%',
                padding: '14px 16px',
                borderRadius: '12px',
                border: `1px solid ${colors.line}`,
                backgroundColor: isInteractive ? 'white' : colors.panel,
                cursor: isInteractive ? 'pointer' : 'default',
                textAlign: 'left',
                opacity: isInteractive ? 1 : 0.9
              }}
            >
              <div>
                <div style={{ fontSize: '15px', fontWeight: 600, color: colors.text }}>
                  {hourRangeText(hour)}
                </div>
                <div style={{ marginTop: '4px', color: colors.textSoft, fontSize: '13px' }}>
                  {hourStatus.status === 'free'
                    ? 'Available for a 1-hour reservation'
                    : hourStatus.status === 'booked'
                      ? 'Enter PIN to cancel if this booking is yours'
                      : hourStatus.status === 'blocked'
                        ? 'Reserved by admin settings'
                        : 'This hour has already ended'}
                </div>
              </div>

              <span style={{
                ...statusPillStyles[hourStatus.status],
                borderRadius: '999px',
                padding: '7px 12px',
                fontSize: '12px',
                fontWeight: 600,
                whiteSpace: 'nowrap'
              }}>
                {statusLabel}
              </span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
};

export default RoomDetailModal;
