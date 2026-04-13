const admin = require('firebase-admin');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { DateTime } = require('luxon');

admin.initializeApp();
const db = admin.firestore();

const SETTINGS_COLLECTION = 'settings';
const SETTINGS_DOC = 'appSettings';
const TIME_ENTRIES_COLLECTION = 'timeEntries';
const SESSIONS_COLLECTION = 'sessions';
const USERS_COLLECTION = 'users';
const ROOM_RESERVATIONS_COLLECTION = 'roomReservations';
const ROOM_BLOCK_RULES_COLLECTION = 'roomBlockRules';
const ROOM_BLOCK_INSTANCES_COLLECTION = 'roomBlockInstances';

const DEFAULT_TIMEZONE = 'America/New_York';
const MAX_HOURS_BEFORE_AUTO_CLOCKOUT = 12;
const OPERATING_HOURS = { start: 7, end: 21 };
const BOOKING_GRACE_MINUTES = 30;
const BLOCK_INSTANCE_WINDOW_DAYS = 90;
const BOOKABLE_ROOM_IDS = new Set(['room1', 'room2', 'room3', 'room4', 'room5', 'office', 'big', 'front']);

const roundToNearest15 = (hours) => Math.floor(hours * 4) / 4;
const roundToTwoDecimals = (hours) => Math.round(hours * 100) / 100;

const roundHours = (hours, type) => {
  if (type === 'tutoring') return roundToNearest15(hours);
  return roundToTwoDecimals(hours);
};

const getSettingsRef = () => db.collection(SETTINGS_COLLECTION).doc(SETTINGS_DOC);
const getSessionRef = (userId) => db.collection(SESSIONS_COLLECTION).doc(userId);
const getReservationRef = (roomId, date, startHour) => (
  db.collection(ROOM_RESERVATIONS_COLLECTION).doc(`${roomId}_${date}_${startHour}`)
);
const getBlockInstanceRef = (roomId, date, startHour) => (
  db.collection(ROOM_BLOCK_INSTANCES_COLLECTION).doc(`${roomId}_${date}_${startHour}`)
);

const chunkArray = (items, size) => {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
};

const getAppTimezone = async () => {
  const settingsSnap = await getSettingsRef().get();
  const rawTimezone = settingsSnap.exists && settingsSnap.data().timezone
    ? settingsSnap.data().timezone
    : DEFAULT_TIMEZONE;

  return DateTime.now().setZone(rawTimezone).isValid ? rawTimezone : DEFAULT_TIMEZONE;
};

const getAutoClockOutDetails = (clockInISO, timezone) => {
  const tz = timezone || DEFAULT_TIMEZONE;
  const clockInUtc = DateTime.fromISO(clockInISO, { zone: 'utc' });
  if (!clockInUtc.isValid) return null;

  const clockInLocal = clockInUtc.setZone(tz);
  const twelveHourCutoff = clockInLocal.plus({ hours: MAX_HOURS_BEFORE_AUTO_CLOCKOUT });
  const endOfDay = clockInLocal.set({ hour: 23, minute: 59, second: 0, millisecond: 0 });
  const useTwelveHourLimit = twelveHourCutoff < endOfDay;
  const autoLocal = useTwelveHourLimit ? twelveHourCutoff : endOfDay;

  return {
    autoUtc: autoLocal.toUTC(),
    autoClockOutReason: useTwelveHourLimit ? 'twelve_hour_limit' : 'end_of_day'
  };
};

const assertValidHour = (hour) => {
  if (!Number.isInteger(hour) || hour < OPERATING_HOURS.start || hour >= OPERATING_HOURS.end) {
    throw new HttpsError('invalid-argument', 'Invalid room booking hour.');
  }
};

const assertValidRoom = (roomId) => {
  if (!BOOKABLE_ROOM_IDS.has(roomId)) {
    throw new HttpsError('invalid-argument', 'That room cannot be booked.');
  }
};

const assertValidDate = (dateStr, timezone) => {
  const date = DateTime.fromISO(dateStr, { zone: timezone });
  if (!date.isValid) {
    throw new HttpsError('invalid-argument', 'Invalid booking date.');
  }
  return date.startOf('day');
};

const assertValidRuleInput = (data, timezone) => {
  assertValidRoom(data.roomId);
  if (!data.title || !String(data.title).trim()) {
    throw new HttpsError('invalid-argument', 'Please provide a title for the room block.');
  }

  if (!['once', 'daily', 'weekdays', 'weekends', 'weekly', 'custom'].includes(data.recurrenceType)) {
    throw new HttpsError('invalid-argument', 'Invalid recurrence type.');
  }

  assertValidHour(data.startHour);
  if (!Number.isInteger(data.endHour) || data.endHour <= data.startHour || data.endHour > OPERATING_HOURS.end) {
    throw new HttpsError('invalid-argument', 'Invalid room block time range.');
  }

  const startDate = assertValidDate(data.startDate, timezone);
  const endDate = data.endDate ? assertValidDate(data.endDate, timezone) : null;
  if (endDate && endDate < startDate) {
    throw new HttpsError('invalid-argument', 'Block end date cannot be before the start date.');
  }

  if (data.recurrenceType === 'custom') {
    const days = Array.isArray(data.recurrenceDays) ? data.recurrenceDays : [];
    const allValid = days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6);
    if (!days.length || !allValid) {
      throw new HttpsError('invalid-argument', 'Choose at least one custom repeat day.');
    }
  }

  return { startDate, endDate };
};

const getUserByPin = async (pin, { requireOwner = false } = {}) => {
  const trimmedPin = String(pin || '').trim();
  if (!trimmedPin) {
    throw new HttpsError('invalid-argument', 'PIN is required.');
  }

  let usersQuery = db.collection(USERS_COLLECTION)
    .where('pin', '==', trimmedPin)
    .where('isActive', '==', true);

  if (requireOwner) {
    usersQuery = usersQuery.where('role', '==', 'owner');
  }

  const snapshot = await usersQuery.limit(1).get();
  if (snapshot.empty) {
    throw new HttpsError('permission-denied', requireOwner ? 'Invalid admin PIN.' : 'Invalid PIN or inactive account.');
  }

  const userDoc = snapshot.docs[0];
  return {
    id: userDoc.id,
    ...userDoc.data()
  };
};

const getActiveOwnerSessionUser = async ({ userId, deviceId } = {}) => {
  const trimmedUserId = String(userId || '').trim();
  const trimmedDeviceId = String(deviceId || '').trim();

  if (!trimmedUserId || !trimmedDeviceId) {
    return null;
  }

  const [userSnap, sessionSnap] = await Promise.all([
    db.collection(USERS_COLLECTION).doc(trimmedUserId).get(),
    getSessionRef(trimmedUserId).get()
  ]);

  if (!userSnap.exists || !sessionSnap.exists) {
    return null;
  }

  const userData = userSnap.data();
  const sessionData = sessionSnap.data();

  if (
    !userData?.isActive ||
    userData?.role !== 'owner' ||
    sessionData?.status !== 'active' ||
    sessionData?.activeDeviceId !== trimmedDeviceId
  ) {
    return null;
  }

  return {
    id: userSnap.id,
    ...userData
  };
};

const getAuthorizedOwner = async ({ adminPin, ownerUserId, deviceId } = {}) => {
  const sessionOwner = await getActiveOwnerSessionUser({ userId: ownerUserId, deviceId });
  if (sessionOwner) return sessionOwner;
  return getUserByPin(adminPin, { requireOwner: true });
};

const getRuleDateWindow = (rule, timezone) => {
  const now = DateTime.now().setZone(timezone).startOf('day');
  const ruleStart = DateTime.fromISO(rule.startDate, { zone: timezone }).startOf('day');
  const ruleEnd = rule.endDate
    ? DateTime.fromISO(rule.endDate, { zone: timezone }).startOf('day')
    : now.plus({ days: BLOCK_INSTANCE_WINDOW_DAYS - 1 });

  const windowStart = ruleStart > now ? ruleStart : now;
  const windowLimit = now.plus({ days: BLOCK_INSTANCE_WINDOW_DAYS - 1 });
  const windowEnd = ruleEnd < windowLimit ? ruleEnd : windowLimit;

  return { windowStart, windowEnd };
};

const matchesRuleOnDate = (rule, dateTime, timezone) => {
  const weekday = Number(dateTime.toFormat('c')) % 7;
  switch (rule.recurrenceType) {
    case 'once':
      return dateTime.toFormat('yyyy-MM-dd') === rule.startDate;
    case 'daily':
      return true;
    case 'weekdays':
      return weekday >= 1 && weekday <= 5;
    case 'weekends':
      return weekday === 0 || weekday === 6;
    case 'weekly': {
      const startDay = Number(DateTime.fromISO(rule.startDate, { zone: timezone }).toFormat('c')) % 7;
      return weekday === startDay;
    }
    case 'custom':
      return (rule.recurrenceDays || []).includes(weekday);
    default:
      return false;
  }
};

const buildBlockInstancesForRule = (rule, timezone) => {
  const { windowStart, windowEnd } = getRuleDateWindow(rule, timezone);
  if (windowEnd < windowStart) return [];

  const instances = [];
  let cursor = windowStart;
  while (cursor <= windowEnd) {
    if (matchesRuleOnDate(rule, cursor, timezone)) {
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

const ensureInstancesAreAvailable = async (instances) => {
  // Run all existence checks in parallel (chunked to avoid hitting Firestore read limits)
  const chunks = chunkArray(instances, 200);
  for (const chunk of chunks) {
    const results = await Promise.all(
      chunk.flatMap((instance) => [
        getBlockInstanceRef(instance.roomId, instance.date, instance.startHour).get(),
        getReservationRef(instance.roomId, instance.date, instance.startHour).get()
      ])
    );

    for (let i = 0; i < results.length; i += 2) {
      const existingBlock = results[i];
      const existingReservation = results[i + 1];
      if (existingBlock.exists) {
        throw new HttpsError('already-exists', 'One or more room block hours conflict with an existing block.');
      }
      if (existingReservation.exists) {
        throw new HttpsError('failed-precondition', 'One or more room block hours already have a tutor booking.');
      }
    }
  }
};

const writeInstancesInBatches = async (instances, transform) => {
  const chunks = chunkArray(instances, 400);
  for (const chunk of chunks) {
    const batch = db.batch();
    chunk.forEach((instance) => {
      transform(batch, instance);
    });
    await batch.commit();
  }
};

exports.reserveRoomSlot = onCall(async (request) => {
  const { roomId, date, startHour, pin } = request.data || {};
  const timezone = await getAppTimezone();
  const bookingDate = assertValidDate(date, timezone);
  assertValidRoom(roomId);
  assertValidHour(startHour);

  const slotStart = bookingDate.set({ hour: startHour, minute: 0, second: 0, millisecond: 0 });
  const bookingCutoff = slotStart.plus({ minutes: BOOKING_GRACE_MINUTES });
  const now = DateTime.now().setZone(timezone);
  if (bookingCutoff <= now) {
    throw new HttpsError('failed-precondition', 'That room can only be booked during its first 30 minutes.');
  }

  const user = await getUserByPin(pin);
  const reservationRef = getReservationRef(roomId, date, startHour);
  const blockRef = getBlockInstanceRef(roomId, date, startHour);

  let booking = null;
  await db.runTransaction(async (transaction) => {
    const [reservationSnap, blockSnap] = await Promise.all([
      transaction.get(reservationRef),
      transaction.get(blockRef)
    ]);

    if (reservationSnap.exists) {
      throw new HttpsError('already-exists', 'This slot was just booked.');
    }

    if (blockSnap.exists) {
      throw new HttpsError('failed-precondition', 'This room is blocked for that hour.');
    }

    const duplicateEmployeeQuery = db.collection(ROOM_RESERVATIONS_COLLECTION)
      .where('employeeId', '==', user.id)
      .where('date', '==', date)
      .where('startHour', '==', startHour)
      .limit(1);

    const duplicateEmployeeSnap = await transaction.get(duplicateEmployeeQuery);
    if (!duplicateEmployeeSnap.empty) {
      throw new HttpsError('failed-precondition', 'You already have a room booked for that hour.');
    }

    const createdAt = DateTime.utc().toISO();
    booking = {
      roomId,
      date,
      startHour,
      endHour: startHour + 1,
      employeeId: user.id,
      employeeName: user.name,
      createdAt
    };

    transaction.set(reservationRef, booking);
  });

  return {
    bookingId: reservationRef.id,
    booking
  };
});

exports.cancelRoomReservation = onCall(async (request) => {
  const { bookingId, pin } = request.data || {};
  if (!bookingId) {
    throw new HttpsError('invalid-argument', 'Booking ID is required.');
  }

  const user = await getUserByPin(pin);
  const reservationRef = db.collection(ROOM_RESERVATIONS_COLLECTION).doc(bookingId);
  await db.runTransaction(async (transaction) => {
    const reservationSnap = await transaction.get(reservationRef);
    if (!reservationSnap.exists) {
      throw new HttpsError('not-found', 'Booking not found.');
    }

    const booking = reservationSnap.data();
    if (booking.employeeId !== user.id && user.role !== 'owner') {
      throw new HttpsError('permission-denied', 'This is not your booking.');
    }

    transaction.delete(reservationRef);
  });

  return { bookingId };
});

exports.createRoomBlockRule = onCall(async (request) => {
  const {
    roomId,
    title,
    startHour,
    endHour,
    recurrenceType,
    recurrenceDays = [],
    startDate,
    endDate = null,
    adminPin,
    ownerUserId,
    deviceId
  } = request.data || {};

  const timezone = await getAppTimezone();
  assertValidRuleInput({
    roomId,
    title,
    startHour,
    endHour,
    recurrenceType,
    recurrenceDays,
    startDate,
    endDate
  }, timezone);

  const adminUser = await getAuthorizedOwner({ adminPin, ownerUserId, deviceId });
  const ruleRef = db.collection(ROOM_BLOCK_RULES_COLLECTION).doc();
  const createdAt = DateTime.utc().toISO();
  const rule = {
    id: ruleRef.id,
    roomId,
    title: String(title).trim(),
    startHour,
    endHour,
    recurrenceType,
    recurrenceDays: recurrenceType === 'custom' ? recurrenceDays : [],
    startDate,
    endDate,
    active: true,
    createdBy: adminUser.id,
    createdAt
  };

  const instances = buildBlockInstancesForRule(rule, timezone);
  await ensureInstancesAreAvailable(instances);

  await ruleRef.set({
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

  await writeInstancesInBatches(instances, (batch, instance) => {
    batch.set(getBlockInstanceRef(instance.roomId, instance.date, instance.startHour), {
      roomId: instance.roomId,
      date: instance.date,
      startHour: instance.startHour,
      endHour: instance.endHour,
      title: instance.title,
      ruleId: instance.ruleId,
      createdAt
    });
  });

  return {
    ruleId: ruleRef.id,
    createdInstances: instances.length
  };
});

exports.deleteRoomBlockRule = onCall(async (request) => {
  const { ruleId, adminPin, ownerUserId, deviceId } = request.data || {};
  if (!ruleId) {
    throw new HttpsError('invalid-argument', 'Rule ID is required.');
  }

  await getAuthorizedOwner({ adminPin, ownerUserId, deviceId });

  const ruleRef = db.collection(ROOM_BLOCK_RULES_COLLECTION).doc(ruleId);
  const ruleSnap = await ruleRef.get();
  if (!ruleSnap.exists) {
    throw new HttpsError('not-found', 'Room block rule not found.');
  }

  const instancesSnapshot = await db.collection(ROOM_BLOCK_INSTANCES_COLLECTION)
    .where('ruleId', '==', ruleId)
    .get();

  const instanceDocs = instancesSnapshot.docs.map((docSnap) => docSnap.ref);
  await writeInstancesInBatches(instanceDocs, (batch, ref) => {
    batch.delete(ref);
  });
  await ruleRef.delete();

  return {
    ruleId,
    deletedInstances: instanceDocs.length
  };
});

exports.syncRoomBlockInstances = onCall(async (request) => {
  await getUserByPin(request.data?.adminPin, { requireOwner: true });
  const created = await syncRoomBlockInstancesInternal();
  return { created };
});

const syncRoomBlockInstancesInternal = async () => {
  const timezone = await getAppTimezone();
  const rulesSnapshot = await db.collection(ROOM_BLOCK_RULES_COLLECTION)
    .where('active', '==', true)
    .get();

  let createdCount = 0;
  for (const ruleDoc of rulesSnapshot.docs) {
    const rule = { id: ruleDoc.id, ...ruleDoc.data() };
    const instances = buildBlockInstancesForRule(rule, timezone);
    const missingInstances = [];

    const chunks = chunkArray(instances, 200);
    for (const chunk of chunks) {
      const results = await Promise.all(
        chunk.flatMap((instance) => [
          getBlockInstanceRef(instance.roomId, instance.date, instance.startHour).get(),
          getReservationRef(instance.roomId, instance.date, instance.startHour).get()
        ])
      );
      for (let i = 0; i < results.length; i += 2) {
        if (!results[i].exists && !results[i + 1].exists) {
          missingInstances.push(chunk[i / 2]);
        }
      }
    }

    if (!missingInstances.length) continue;

    createdCount += missingInstances.length;
    await writeInstancesInBatches(missingInstances, (batch, instance) => {
      batch.set(getBlockInstanceRef(instance.roomId, instance.date, instance.startHour), {
        roomId: instance.roomId,
        date: instance.date,
        startHour: instance.startHour,
        endHour: instance.endHour,
        title: instance.title,
        ruleId: instance.ruleId,
        createdAt: DateTime.utc().toISO()
      });
    });
  }

  return createdCount;
};

exports.syncRoomBlockInstancesDaily = onSchedule(
  { schedule: '0 5 * * *', timeZone: 'UTC' },
  async () => {
    const created = await syncRoomBlockInstancesInternal();
    console.log(`Room block sync created ${created} future block instances.`);
  }
);

exports.autoClockOutTimeEntries = onSchedule(
  { schedule: 'every 5 minutes', timeZone: 'UTC' },
  async () => {
    const timezone = await getAppTimezone();

    const nowUtc = DateTime.utc();
    const querySnap = await db
      .collection(TIME_ENTRIES_COLLECTION)
      .where('clockOut', '==', null)
      .get();

    if (querySnap.empty) {
      console.log('Auto clock-out: no active entries found.');
      return;
    }

    let updates = 0;
    const updatesToApply = [];

    querySnap.forEach((entryDoc) => {
      const entry = entryDoc.data();
      if (!entry.clockIn) return;

      const autoDetails = getAutoClockOutDetails(entry.clockIn, timezone);
      if (!autoDetails) return;

      if (nowUtc.toMillis() >= autoDetails.autoUtc.toMillis()) {
        const clockInUtc = DateTime.fromISO(entry.clockIn, { zone: 'utc' });
        const rawHours = (autoDetails.autoUtc.toMillis() - clockInUtc.toMillis()) / 3600000;
        const totalHours = Math.max(0, roundHours(rawHours, entry.type));
        updatesToApply.push({
          entryDoc,
          entry,
          updateData: {
            clockOut: autoDetails.autoUtc.toISO(),
            totalHours,
            isAutoClockOut: true,
            autoClockOutReason: autoDetails.autoClockOutReason,
            autoClockOutDeadline: autoDetails.autoUtc.toISO(),
            clockOutReason: autoDetails.autoClockOutReason,
            closedBy: 'system'
          },
          appliedAt: autoDetails.autoUtc.toISO()
        });
      }
    });

    for (const pending of updatesToApply) {
      await db.runTransaction(async (transaction) => {
        const latestEntrySnap = await transaction.get(pending.entryDoc.ref);
        if (!latestEntrySnap.exists || latestEntrySnap.data().clockOut) {
          return;
        }

        let sessionSnap = null;
        if (pending.entry.employeeId) {
          const sessionRef = getSessionRef(pending.entry.employeeId);
          sessionSnap = await transaction.get(sessionRef);
        }

        transaction.update(pending.entryDoc.ref, pending.updateData);

        if (sessionSnap?.exists && sessionSnap.data().activeEntryId === pending.entryDoc.id) {
          const currentVersion = sessionSnap.data().sessionVersion || 0;
          transaction.set(sessionSnap.ref, {
            sessionVersion: currentVersion + 1,
            activeEntryId: null,
            activeEntryStartedAt: null,
            lastClockActionAt: pending.appliedAt
          }, { merge: true });
        }

        updates += 1;
      });
    }

    if (updates > 0) {
      console.log(`Auto clock-out: updated ${updates} entries.`);
    } else {
      console.log('Auto clock-out: no entries needed updates.');
    }
  }
);
