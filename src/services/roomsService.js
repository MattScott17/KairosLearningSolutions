import { DateTime } from 'luxon';
import { functions, db } from '../firebase/config';
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  where
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { getCurrentDeviceId } from './authService';

const ROOM_RESERVATIONS_COLLECTION = 'roomReservations';
const ROOM_BLOCK_RULES_COLLECTION = 'roomBlockRules';
const ROOM_BLOCK_INSTANCES_COLLECTION = 'roomBlockInstances';
const DEFAULT_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles';

export const OPERATING_HOURS = { start: 7, end: 21 };
const BOOKING_GRACE_MINUTES = 30;

export const ROOMS = [
  { id: 'big', label: 'Big Room', bookable: true },
  { id: 'room5', label: 'Room 5 - Art Room', bookable: true },
  { id: 'room6', label: 'Storage', bookable: false },
  { id: 'office', label: 'Office Room', bookable: true },
  { id: 'room4', label: 'Room 4 - Tutoring Room', bookable: true },
  { id: 'bath1', label: 'Bathroom', bookable: false },
  { id: 'room3', label: 'Room 3 - Kinder', bookable: true },
  { id: 'bath2', label: 'Bathroom', bookable: false },
  { id: 'room2', label: 'Room 2 - TK Room', bookable: true },
  { id: 'front', label: 'Front Room', bookable: true },
  { id: 'room1', label: 'Room 1 - Play Room', bookable: true }
];

const reserveRoomSlotCallable = httpsCallable(functions, 'reserveRoomSlot');
const cancelRoomReservationCallable = httpsCallable(functions, 'cancelRoomReservation');
const createRoomBlockRuleCallable = httpsCallable(functions, 'createRoomBlockRule');
const deleteRoomBlockRuleCallable = httpsCallable(functions, 'deleteRoomBlockRule');

export const normalizeTimezone = (timezone) => {
  if (!timezone) return DEFAULT_TIMEZONE;
  return DateTime.now().setZone(timezone).isValid ? timezone : DEFAULT_TIMEZONE;
};

const getZone = (timezone) => normalizeTimezone(timezone);

export const getTodayInTimezone = (timezone = DEFAULT_TIMEZONE) => (
  DateTime.now().setZone(getZone(timezone)).toFormat('yyyy-MM-dd')
);

export const getCurrentHourInTimezone = (timezone = DEFAULT_TIMEZONE) => (
  DateTime.now().setZone(getZone(timezone)).hour
);

export const formatHourLabel = (hour) => {
  const start = DateTime.fromObject({ hour, minute: 0 });
  const end = start.plus({ hours: 1 });
  return `${start.toFormat('h:mm a')} - ${end.toFormat('h:mm a')}`;
};

const compareByTime = (a, b) => {
  if (a.date !== b.date) return a.date.localeCompare(b.date);
  if (a.startHour !== b.startHour) return a.startHour - b.startHour;
  return (a.roomLabel || a.roomId).localeCompare(b.roomLabel || b.roomId);
};

const isPastSlot = (dateStr, hour, timezone) => {
  const zone = getZone(timezone);
  const now = DateTime.now().setZone(zone);
  const slotStart = DateTime.fromISO(`${dateStr}T${String(hour).padStart(2, '0')}:00:00`, { zone });
  return slotStart.plus({ minutes: BOOKING_GRACE_MINUTES }) <= now;
};

const getReservationForHour = (roomId, dateStr, hour, bookings) => (
  bookings.find((booking) => (
    booking.roomId === roomId &&
    booking.date === dateStr &&
    booking.startHour === hour
  )) || null
);

const getBlockForHour = (roomId, dateStr, hour, blocks) => (
  blocks.find((block) => (
    block.roomId === roomId &&
    block.date === dateStr &&
    block.startHour === hour
  )) || null
);

export const getHourStatus = (roomId, hour, bookings, blocks, dateStr, timezone = DEFAULT_TIMEZONE) => {
  const reservation = getReservationForHour(roomId, dateStr, hour, bookings);
  if (reservation) {
    return {
      status: 'booked',
      employeeName: reservation.employeeName,
      bookingId: reservation.id,
      booking: reservation
    };
  }

  const block = getBlockForHour(roomId, dateStr, hour, blocks);
  if (block) {
    return {
      status: 'blocked',
      reason: block.title || 'Blocked',
      block
    };
  }

  if (isPastSlot(dateStr, hour, timezone)) {
    return {
      status: 'past'
    };
  }

  return {
    status: 'free'
  };
};

export const getRoomStatus = (roomId, bookings, blocks, dateStr, timezone = DEFAULT_TIMEZONE) => {
  const room = ROOMS.find((item) => item.id === roomId);
  if (!room?.bookable) return 'neutral';

  const now = DateTime.now().setZone(getZone(timezone));
  const isToday = dateStr === getTodayInTimezone(timezone);

  if (
    isToday &&
    (now.hour < OPERATING_HOURS.start || now.hour >= OPERATING_HOURS.end)
  ) {
    return 'grey';
  }

  const upcomingHours = [];
  for (let hour = OPERATING_HOURS.start; hour < OPERATING_HOURS.end; hour += 1) {
    const slotStart = DateTime.fromISO(`${dateStr}T${String(hour).padStart(2, '0')}:00:00`, { zone: getZone(timezone) });
    if (isToday && slotStart.plus({ minutes: BOOKING_GRACE_MINUTES }) <= now) continue;
    upcomingHours.push(hour);
  }

  if (upcomingHours.length === 0) {
    return 'grey';
  }

  const hasFreeUpcomingHour = upcomingHours.some((hour) => (
    getHourStatus(roomId, hour, bookings, blocks, dateStr, timezone).status === 'free'
  ));

  if (!hasFreeUpcomingHour) {
    return 'grey';
  }

  const currentHourStatus = getHourStatus(
    roomId,
    Math.max(getCurrentHourInTimezone(timezone), OPERATING_HOURS.start),
    bookings,
    blocks,
    dateStr,
    timezone
  ).status;

  return currentHourStatus === 'booked' || currentHourStatus === 'blocked'
    ? 'red'
    : 'green';
};

export const subscribeToRoomData = (todayDate, callback) => {
  const reservationsQuery = query(
    collection(db, ROOM_RESERVATIONS_COLLECTION),
    where('date', '==', todayDate)
  );

  const blocksQuery = query(
    collection(db, ROOM_BLOCK_INSTANCES_COLLECTION),
    where('date', '==', todayDate)
  );

  let latestBookings = null;
  let latestBlocks = null;

  const emit = () => {
    if (!latestBookings || !latestBlocks) return;
    callback({
      bookings: latestBookings,
      blocks: latestBlocks
    });
  };

  const unsubscribeBookings = onSnapshot(reservationsQuery, (snapshot) => {
    latestBookings = snapshot.docs.map((docSnapshot) => ({
      id: docSnapshot.id,
      ...docSnapshot.data()
    }));
    emit();
  });

  const unsubscribeBlocks = onSnapshot(blocksQuery, (snapshot) => {
    latestBlocks = snapshot.docs.map((docSnapshot) => ({
      id: docSnapshot.id,
      ...docSnapshot.data()
    }));
    emit();
  });

  return () => {
    unsubscribeBookings();
    unsubscribeBlocks();
  };
};

export const reserveRoomSlot = async ({ roomId, date, startHour, pin }) => {
  const response = await reserveRoomSlotCallable({ roomId, date, startHour, pin });
  return response.data;
};

export const cancelRoomReservation = async ({ bookingId, pin, currentUser }) => {
  if (currentUser?.role === 'owner') {
    await deleteDoc(doc(db, ROOM_RESERVATIONS_COLLECTION, bookingId));
    return { bookingId };
  }

  const response = await cancelRoomReservationCallable({ bookingId, pin });
  return response.data;
};

export const createRoomBlockRule = async ({
  roomId,
  title,
  startHour,
  endHour,
  recurrenceType,
  recurrenceDays,
  startDate,
  endDate,
  adminPin,
  currentUser,
  timezone = DEFAULT_TIMEZONE
}) => {
  const response = await createRoomBlockRuleCallable({
    roomId,
    title,
    startHour,
    endHour,
    recurrenceType,
    recurrenceDays,
    startDate,
    endDate,
    adminPin,
    ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
    deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
  });

  return response.data;
};

export const deleteRoomBlockRule = async ({ ruleId, adminPin, currentUser }) => {
  const response = await deleteRoomBlockRuleCallable({
    ruleId,
    adminPin,
    ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
    deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
  });
  return response.data;
};

export const getUpcomingBookings = async (todayDate) => {
  const bookingsQuery = query(
    collection(db, ROOM_RESERVATIONS_COLLECTION),
    where('date', '>=', todayDate),
    orderBy('date')
  );
  const snapshot = await getDocs(bookingsQuery);
  return snapshot.docs
    .map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }))
    .sort(compareByTime);
};

export const getAllBlockRules = async () => {
  const snapshot = await getDocs(collection(db, ROOM_BLOCK_RULES_COLLECTION));
  return snapshot.docs
    .map((docSnapshot) => ({ id: docSnapshot.id, ...docSnapshot.data() }))
    .sort((a, b) => {
      if (a.roomId !== b.roomId) return a.roomId.localeCompare(b.roomId);
      if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
      return a.startHour - b.startHour;
    });
};

export const describeRecurrence = (rule) => {
  switch (rule.recurrenceType) {
    case 'once':
      return `Once on ${rule.startDate}`;
    case 'daily':
      return 'Every day';
    case 'weekdays':
      return 'Weekdays';
    case 'weekends':
      return 'Weekends';
    case 'weekly':
      return `Weekly from ${rule.startDate}`;
    case 'custom': {
      const labels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const days = (rule.recurrenceDays || []).map((day) => labels[day]).join(', ');
      return days ? `Custom: ${days}` : 'Custom';
    }
    default:
      return 'Repeats';
  }
};
