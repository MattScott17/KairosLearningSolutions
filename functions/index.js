const admin = require('firebase-admin');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { DateTime } = require('luxon');

admin.initializeApp();
const db = admin.firestore();

const SETTINGS_COLLECTION = 'settings';
const SETTINGS_DOC = 'appSettings';
const TIME_ENTRIES_COLLECTION = 'timeEntries';
const SESSIONS_COLLECTION = 'sessions';
const DEFAULT_TIMEZONE = 'America/New_York';
const MAX_HOURS_BEFORE_AUTO_CLOCKOUT = 12;

const roundToNearest15 = (hours) => Math.floor(hours * 4) / 4;
const roundToTwoDecimals = (hours) => Math.round(hours * 100) / 100;

const roundHours = (hours, type) => {
  if (type === 'tutoring') return roundToNearest15(hours);
  return roundToTwoDecimals(hours);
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

exports.autoClockOutTimeEntries = onSchedule(
  { schedule: 'every 5 minutes', timeZone: 'UTC' },
  async () => {
    const settingsRef = db.collection(SETTINGS_COLLECTION).doc(SETTINGS_DOC);
    const settingsSnap = await settingsRef.get();
    const timezone = settingsSnap.exists && settingsSnap.data().timezone
      ? settingsSnap.data().timezone
      : DEFAULT_TIMEZONE;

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
        if (!latestEntrySnap.exists() || latestEntrySnap.data().clockOut) {
          return;
        }

        transaction.update(pending.entryDoc.ref, pending.updateData);

        if (pending.entry.employeeId) {
          const sessionRef = db.collection(SESSIONS_COLLECTION).doc(pending.entry.employeeId);
          const sessionSnap = await transaction.get(sessionRef);
          if (sessionSnap.exists() && sessionSnap.data().activeEntryId === pending.entryDoc.id) {
            transaction.set(sessionRef, {
              activeEntryId: null,
              activeEntryStartedAt: null,
              lastClockActionAt: pending.appliedAt
            }, { merge: true });
          }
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
