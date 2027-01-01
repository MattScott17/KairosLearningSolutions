import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { enterPin } from './helpers.js';
import { db, getDoc, seedPerson, unique } from './seed.js';

// Room Availability, the admin Rooms tab, tutor availability and the Company
// Schedule. Rooms only open 7 AM to 9 PM business time, so these run in a zone
// where it is mid-morning right now, whatever time the suite is run.
const midMorningZone = () => {
  const offset = 10 - DateTime.utc().hour; // -13..10
  const hours = offset < -12 ? offset + 24 : offset;
  // Etc/GMT names have the sign the other way round.
  return hours === 0 ? 'Etc/GMT' : `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}`;
};
const zone = midMorningZone();
const settings = () => db().collection('settings').doc('appSettings');
let zoneBefore;

test.beforeAll(async () => {
  zoneBefore = (await settings().get()).data().timezone;
  await settings().set({ timezone: zone }, { merge: true });
});
test.afterAll(async () => {
  await settings().set({ timezone: zoneBefore }, { merge: true });
});

const today = () => DateTime.now().setZone(zone).toFormat('yyyy-MM-dd');
const signIn = async (page, person) => {
  await page.goto('/');
  await enterPin(page, person.pin);
  await expect(page.getByText(/^Hi, /)).toBeVisible();
};
const roomButton = (page, label) => page.getByRole('button', { name: new RegExp(`^${label}`) });

test('book a room with a PIN, a stranger cannot cancel it, the owner of it can', async ({ page }) => {
  const person = await seedPerson();
  const stranger = await seedPerson();
  await signIn(page, person);
  await page.getByRole('button', { name: 'Room Availability' }).click();
  await roomButton(page, 'Room 2').click();
  const hour = page.getByRole('dialog').getByRole('button', { name: /^3:00 PM - 4:00 PM/ });
  await expect(hour).toContainText('Free');
  await hour.click();
  await expect(page.getByRole('heading', { name: 'Confirm Booking' })).toBeVisible();
  await enterPin(page, person.pin);
  await expect(page.getByText('Room booked!')).toBeVisible();
  const id = `room2_${today()}_15`;
  expect(await getDoc('roomReservations', id)).toMatchObject({ employeeId: person.id });

  await expect(page.getByRole('dialog')).toHaveCount(0);
  await roomButton(page, 'Room 2').click();
  await expect(hour).toContainText(`Booked by ${person.name}`);
  await hour.click();
  await enterPin(page, stranger.pin);
  await expect(page.getByText('This is not your booking.', { exact: false })).toBeVisible();
  expect(await getDoc('roomReservations', id)).toBeTruthy();
  await enterPin(page, person.pin);
  await expect(page.getByText('Booking cancelled.')).toBeVisible();
  expect(await getDoc('roomReservations', id)).toBeUndefined();
});

test('admin Rooms tab: create a block, see it on the plan, delete it', async ({ page }) => {
  const owner = await seedPerson({ role: 'owner' });
  const title = `Block ${unique()}`;
  await signIn(page, owner);
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await page.getByRole('button', { name: 'Rooms', exact: true }).click();
  await page.getByRole('button', { name: /^Select room/ }).click();
  await page.getByRole('option', { name: 'Room 3' }).click();
  await page.getByPlaceholder('Example: Reading intervention').fill(title);
  await page.getByRole('button', { name: /^Start time/ }).click();
  await page.getByRole('option', { name: '2:00 PM', exact: true }).click();
  await page.getByRole('button', { name: /^End time/ }).click();
  await page.getByRole('option', { name: '4:00 PM', exact: true }).click();

  await page.getByRole('button', { name: 'Custom', exact: true }).click();
  await page.getByRole('button', { name: 'Create Block' }).click();
  await expect(page.getByText('Select at least one day for a custom recurrence.')).toBeVisible();
  for (const label of ['Every Day', 'Weekdays', 'Weekends', 'Weekly', 'Once']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  await page.getByRole('button', { name: 'Create Block' }).click();
  await expect(page.getByText('Room block created.')).toBeVisible();
  for (const hour of [14, 15]) {
    expect(await getDoc('roomBlockInstances', `room3_${today()}_${hour}`)).toMatchObject({ title });
  }
  expect(await getDoc('roomBlockInstances', `room3_${today()}_16`)).toBeUndefined();

  const row = page.getByText(title).locator('..').locator('..');
  await row.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await row.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Room block deleted.')).toBeVisible();
  await expect.poll(async () => getDoc('roomBlockInstances', `room3_${today()}_14`)).toBeUndefined();
});

test('tutor availability: hours, subjects and Save', async ({ page }) => {
  const tutor = await seedPerson({ isTutor: true });
  await signIn(page, tutor);
  await page.getByRole('button', { name: 'My Availability' }).click();
  const slot = page.getByRole('checkbox', { name: 'Tuesday 4:00 PM' });
  await slot.click();
  await expect(slot).toBeChecked();
  await page.getByRole('button', { name: /Add.*[Ss]ubject/ }).click();
  await page.getByRole('button', { name: /^Save/ }).click();
  await expect.poll(async () => JSON.stringify((await getDoc('tutorAvailability', tutor.id)) || {})).toContain('16');
});

const openSchedule = async (page) => {
  const owner = await seedPerson({ role: 'owner' });
  await signIn(page, owner);
  await page.getByRole('button', { name: 'Company Schedule' }).click();
  await expect(page.getByRole('button', { name: '+ New Event' })).toBeVisible();
  return owner;
};
const eventByTitle = async (title) => {
  const snap = await db().collection('calendarEvents').where('title', '==', title).get();
  return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
};
const createEvent = async (page, title, extra = async () => {}) => {
  await page.getByRole('button', { name: '+ New Event' }).click();
  const dialog = page.getByRole('dialog', { name: 'New Event' });
  await dialog.getByLabel('Title *').fill(title);
  await dialog.getByLabel('Start Time').selectOption('14');
  await extra(dialog);
  await dialog.getByRole('button', { name: /^Create/ }).click();
  await expect(page.getByText('Event created.')).toBeVisible();
};

test('schedule: create, reserve and release a room, edit, delete', async ({ page }) => {
  await openSchedule(page);
  const title = `Event ${unique()}`;
  await createEvent(page, title);
  const [saved] = await eventByTitle(title);
  expect(DateTime.fromISO(saved.start).setZone(zone).toFormat('yyyy-MM-dd HH:mm')).toBe(`${today()} 14:00`);

  await page.getByRole('button', { name: 'Agenda' }).click();
  const open = () => page.getByText(title, { exact: true }).first().click();
  await open();
  await page.getByRole('dialog').getByRole('combobox').selectOption({ label: 'Room 4 - Tutoring Room' });
  await page.getByRole('button', { name: 'Reserve Room' }).click();
  await expect(page.getByText('Room reserved.')).toBeVisible();
  expect(await getDoc('roomReservations', `room4_${today()}_14`)).toBeTruthy();
  await open();
  await page.getByRole('button', { name: 'Remove Room' }).click();
  await expect(page.getByText('Room reservation removed.')).toBeVisible();
  expect(await getDoc('roomReservations', `room4_${today()}_14`)).toBeUndefined();

  await open();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Duration (minutes)').fill('90');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Event updated.')).toBeVisible();
  const [edited] = await eventByTitle(title);
  expect(Date.parse(edited.end) - Date.parse(edited.start)).toBe(90 * 60 * 1000);

  await open();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Delete event' }).click();
  await expect(page.getByText('Event deleted.')).toBeVisible();
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
});

test('schedule: the color picked for a new event is the color saved', async ({ page }) => {
  await openSchedule(page);
  const title = `Color ${unique()}`;
  let picked;
  await createEvent(page, title, async (dialog) => {
    const color = dialog.getByLabel('Color');
    picked = await color.locator('option').last().getAttribute('value');
    await color.selectOption(picked);
  });
  const [saved] = await eventByTitle(title);
  expect(saved.color).toBe(picked);
});

test('schedule: a repeating event can lose one day or the whole series', async ({ page }) => {
  await openSchedule(page);
  const title = `Series ${unique()}`;
  await createEvent(page, title, async (dialog) => {
    await dialog.getByLabel(/Repeat/).selectOption('daily');
  });
  const live = async () => (await eventByTitle(title)).filter((event) => !event.isCanceled).length;
  const count = await live();
  expect(count).toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Agenda' }).click();
  await page.getByText(title, { exact: true }).first().click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Just this one' }).click();
  await page.getByRole('button', { name: 'Delete event' }).click();
  await expect.poll(live).toBe(count - 1);
  await page.getByText(title, { exact: true }).first().click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Whole series' }).click();
  await page.getByRole('button', { name: 'Delete series' }).click();
  await expect.poll(live).toBe(0);
});

// The grid used to be drawn on the device's clock while the popup used the
// business clock, so a laptop in another zone showed the event at two times.
test.describe('on a device half a day away', () => {
  test.use({ timezoneId: DateTime.now().setZone(zone).offset > 60 ? 'Etc/GMT+12' : 'Pacific/Kiritimati' });

  test('schedule: the calendar shows business time', async ({ page }) => {
    await openSchedule(page);
    const title = `Away ${unique()}`;
    await createEvent(page, title);
    await page.getByRole('button', { name: 'Day', exact: true }).click();
    await expect(page.locator('.rbc-toolbar-label')).toContainText(DateTime.now().setZone(zone).toFormat('MMM dd'));
    const event = page.getByTitle(`2:00 PM – 3:00 PM: ${title}`);
    await expect(event).toBeVisible();
    await event.click();
    await expect(page.getByRole('dialog').getByText(`${DateTime.now().setZone(zone).toFormat('MMM d, yyyy')}, 2:00 PM – 3:00 PM`)).toBeVisible();
  });
});

test('admin Rooms tab: an owner can cancel somebody else\'s booking', async ({ page }) => {
  const person = await seedPerson();
  const id = `room3_${today()}_17`;
  await db().collection('roomReservations').doc(id).set({
    roomId: 'room3', date: today(), startHour: 17, endHour: 18, employeeId: person.id, employeeName: person.name, createdAt: new Date().toISOString()
  });
  await signIn(page, await seedPerson({ role: 'owner' }));
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await page.getByRole('button', { name: 'Rooms', exact: true }).click();
  const cancel = page.locator('div').filter({ hasText: `Booked by ${person.name}` }).getByRole('button', { name: 'Cancel', exact: true }).last();
  await cancel.click();
  await page.getByRole('dialog', { name: 'Cancel booking?' }).getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('Booking canceled.')).toBeVisible({ timeout: 15000 });
  expect(await getDoc('roomReservations', id)).toBeUndefined();
});

test('schedule: every box of a repeating event saves, and an edit can change the whole series', async ({ page }) => {
  await openSchedule(page);
  const title = `Series ${unique()}`;
  const start = DateTime.now().setZone(zone).plus({ days: 1 });
  const days = [start, start.plus({ days: 1 })];
  await createEvent(page, title, async (dialog) => {
    await dialog.getByLabel('Start Date *').fill(start.toFormat('yyyy-MM-dd'));
    await dialog.getByLabel('Duration (minutes)').fill('45');
    await dialog.locator('#create-event-parents').check();
    await dialog.getByLabel('Repeats').selectOption('custom');
    for (const d of days) await dialog.getByRole('button', { name: d.toFormat('ccc') }).click();
    await dialog.getByLabel('Ends (optional)').fill(start.plus({ days: 7 }).toFormat('yyyy-MM-dd'));
  });
  const made = (await eventByTitle(title)).sort((a, b) => a.start.localeCompare(b.start));
  const when = (event) => DateTime.fromISO(event.start).setZone(zone).toFormat('yyyy-MM-dd HH:mm');
  expect(made.map(when)).toEqual([0, 1, 7].map((n) => `${start.plus({ days: n }).toFormat('yyyy-MM-dd')} 14:00`));
  expect(made.every((e) => e.parentVisible && Date.parse(e.end) - Date.parse(e.start) === 45 * 60000)).toBe(true);

  await page.getByRole('button', { name: 'Agenda' }).click();
  await page.getByText(title, { exact: true }).first().click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.locator('#edit-event-title').fill(`${title} B`);
  await page.locator('#edit-event-color').selectOption({ index: 2 });
  await page.locator('#edit-event-start-hour').selectOption('15');
  await page.locator('#edit-event-parents').uncheck();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Whole series' }).click();
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  const edited = await eventByTitle(`${title} B`);
  expect(edited).toHaveLength(3);
  expect(edited.every((e) => !e.parentVisible && when(e).endsWith('15:00'))).toBe(true);
  expect(new Set(edited.map((e) => e.color)).size).toBe(1);
  expect(edited[0].color).not.toBe(made[0].color);
});
