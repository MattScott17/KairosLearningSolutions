import { DateTime } from 'luxon';
import { functions, db } from '../firebase/config';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  writeBatch,
  where
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';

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

const chunkArray = (items, size) => {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
};

const buildBlockInstancesForRule = (rule, timezone) => {
  const zone = getZone(timezone);
  const now = DateTime.now().setZone(zone).startOf('day');
  const start = DateTime.fromISO(rule.startDate, { zone }).startOf('day');
  const end = rule.endDate
    ? DateTime.fromISO(rule.endDate, { zone }).startOf('day')
    : now.plus({ days: 89 });

  const firstDate = start > now ? start : now;
  const lastDate = end < now.plus({ days: 89 }) ? end : now.plus({ days: 89 });
  const instances = [];

  let cursor = firstDate;
  while (cursor <= lastDate) {
    const weekday = Number(cursor.toFormat('c')) % 7;
    const matches = (() => {
      switch (rule.recurrenceType) {
        case 'once':
          return cursor.toFormat('yyyy-MM-dd') === rule.startDate;
        case 'daily':
          return true;
        case 'weekdays':
          return weekday >= 1 && weekday <= 5;
        case 'weekends':
          return weekday === 0 || weekday === 6;
        case 'weekly': {
          const startDay = Number(DateTime.fromISO(rule.startDate, { zone }).toFormat('c')) % 7;
          return weekday === startDay;
        }
        case 'custom':
          return (rule.recurrenceDays || []).includes(weekday);
        default:
          return false;
      }
    })();

    if (matches) {
      const date = cursor.toFormat('yyyy-MM-dd');
      for (let hour = rule.startHour; hour < rule.endHour; hour += 1) {
        instances.push({
          id: `${rule.roomId}_${date}_${hour}`,
          roomId: rule.roomId,
          date,
          startHour: hour,
          endHour: hour + 1,
          title: rule.title,
          ruleId: rule.id
        });
      }
    }

    cursor = cursor.plus({ days: 1 });
  }

  return instances;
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
  if (currentUser?.role === 'owner') {
    const ruleRef = doc(collection(db, ROOM_BLOCK_RULES_COLLECTION));
    const createdAt = new Date().toISOString();
    const rule = {
      id: ruleRef.id,
      roomId,
      title: String(title || '').trim(),
      startHour,
      endHour,
      recurrenceType,
      recurrenceDays: recurrenceType === 'custom' ? recurrenceDays : [],
      startDate,
      endDate,
      active: true,
      createdBy: currentUser.id,
      createdAt
    };

    const instances = buildBlockInstancesForRule(rule, timezone);
    for (const instance of instances) {
      const [existingBooking, existingBlock] = await Promise.all([
        getDoc(doc(db, ROOM_RESERVATIONS_COLLECTION, instance.id)),
        getDoc(doc(db, ROOM_BLOCK_INSTANCES_COLLECTION, instance.id))
      ]);

      if (existingBooking.exists() || existingBlock.exists()) {
        throw new Error('One or more room block hours already have a booking or block.');
      }
    }

    await setDoc(ruleRef, {
      roomId: rule.roomId,
      title: rule.title,
      startHour: rule.startHour,
      endHour: rule.endHour,
      recurrenceType: rule.recurrenceType,
      recurrenceDays: rule.recurrenceDays,
      startDate: rule.startDate,
      endDate: rule.endDate,
      active: rule.active,
      createdBy: rule.createdBy,
      createdAt: rule.createdAt
    });

    for (const chunk of chunkArray(instances, 400)) {
      const batch = writeBatch(db);
      chunk.forEach((instance) => {
        batch.set(doc(db, ROOM_BLOCK_INSTANCES_COLLECTION, instance.id), {
          roomId: instance.roomId,
          date: instance.date,
          startHour: instance.startHour,
          endHour: instance.endHour,
          title: instance.title,
          ruleId: instance.ruleId,
          createdAt
        });
      });
      await batch.commit();
    }

    return { ruleId: ruleRef.id, createdInstances: instances.length };
  }

  const response = await createRoomBlockRuleCallable({
    roomId,
    title,
    startHour,
    endHour,
    recurrenceType,
    recurrenceDays,
    startDate,
    endDate,
    adminPin
  });

  return response.data;
};

export const deleteRoomBlockRule = async ({ ruleId, adminPin, currentUser }) => {
  if (currentUser?.role === 'owner') {
    const instancesSnapshot = await getDocs(query(
      collection(db, ROOM_BLOCK_INSTANCES_COLLECTION),
      where('ruleId', '==', ruleId)
    ));

    for (const chunk of chunkArray(instancesSnapshot.docs, 400)) {
      const batch = writeBatch(db);
      chunk.forEach((docSnapshot) => batch.delete(docSnapshot.ref));
      await batch.commit();
    }

    await deleteDoc(doc(db, ROOM_BLOCK_RULES_COLLECTION, ruleId));
    return { ruleId };
  }

  const response = await deleteRoomBlockRuleCallable({ ruleId, adminPin });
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
