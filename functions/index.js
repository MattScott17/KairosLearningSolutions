const admin = require('firebase-admin');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { DateTime } = require('luxon');

admin.initializeApp();
const db = admin.firestore();

const SETTINGS_COLLECTION = 'settings';
const SETTINGS_DOC = 'appSettings';
const TIME_ENTRIES_COLLECTION = 'timeEntries';
const DEFAULT_TIMEZONE = 'America/New_York';
const MAX_HOURS_BEFORE_AUTO_CLOCKOUT = 12;

const roundToNearest15 = (hours) => Math.round(hours * 4) / 4;

const getAutoClockOutTime = (clockInISO, timezone) => {
  const tz = timezone || DEFAULT_TIMEZONE;
  const clockInUtc = DateTime.fromISO(clockInISO, { zone: 'utc' });
  if (!clockInUtc.isValid) return null;

  const clockInLocal = clockInUtc.setZone(tz);
  const twelveHourCutoff = clockInLocal.plus({ hours: MAX_HOURS_BEFORE_AUTO_CLOCKOUT });
  const endOfDay = clockInLocal.set({ hour: 23, minute: 59, second: 0, millisecond: 0 });
  const autoLocal = twelveHourCutoff < endOfDay ? twelveHourCutoff : endOfDay;

  return autoLocal.toUTC();
};

exports.autoClockOutTimeEntries = onSchedule(
  { schedule: 'every 15 minutes', timeZone: 'UTC' },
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

    const batch = db.batch();
    let updates = 0;

    querySnap.forEach((doc) => {
      const entry = doc.data();
      if (!entry.clockIn) return;

      const autoUtc = getAutoClockOutTime(entry.clockIn, timezone);
      if (!autoUtc) return;

      if (nowUtc.toMillis() >= autoUtc.toMillis()) {
        const clockInUtc = DateTime.fromISO(entry.clockIn, { zone: 'utc' });
        const rawHours = (autoUtc.toMillis() - clockInUtc.toMillis()) / 3600000;
        const totalHours = roundToNearest15(rawHours);

        batch.update(doc.ref, {
          clockOut: autoUtc.toISO(),
          totalHours: totalHours < 0 ? 0 : totalHours,
          isAutoClockOut: true
        });
        updates += 1;
      }
    });

    if (updates > 0) {
      await batch.commit();
      console.log(`Auto clock-out: updated ${updates} entries.`);
    } else {
      console.log('Auto clock-out: no entries needed updates.');
    }
  }
);
