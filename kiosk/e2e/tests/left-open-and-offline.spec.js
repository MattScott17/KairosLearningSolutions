import { test, expect } from '@playwright/test';
import { DateTime } from 'luxon';
import { enterPin } from './helpers.js';
import { db, entriesFor, seedPerson, seedStudent } from './seed.js';

// The kiosk is on a wall all day, on wifi that drops. What happens when a
// screen is left open past midnight, and when a reply gets lost on the way
// back: the save worked, but the screen never heard.

const ZONE = 'America/New_York'; // what e2e/global-setup.js stores

const signIn = async (page, person) => {
  await page.goto('/');
  await enterPin(page, person.pin);
  await expect(page.getByText(/^Hi, /)).toBeVisible();
};

// The server does the work, then the line drops. Later calls go through.
const loseReply = async (page, name) => {
  let lost = 0;
  await page.route(`**/${name}`, async (route) => {
    if (route.request().method() === 'OPTIONS' || !JSON.parse(route.request().postData() || '{"data":{}}').data.deviceId || lost) return route.continue();
    lost += 1;
    await route.fetch();
    return route.abort();
  });
  return () => lost;
};

const book = (day, person, hour) => {
  const date = day.toFormat('yyyy-MM-dd');
  return db().doc(`roomReservations/office_${date}_${hour}`).set({
    roomId: 'office', date, startHour: hour, endHour: hour + 1, employeeId: person.id, employeeName: person.name, createdAt: new Date().toISOString()
  });
};

for (const where of ['sign in screen', 'dashboard']) {
  test(`room availability left open overnight on the ${where} shows the new day`, async ({ page }) => {
    const person = await seedPerson({ role: 'owner' });
    const tonight = DateTime.now().setZone(ZONE).set({ hour: 18, minute: 10, second: 0, millisecond: 0 });
    await book(tonight, person, 18);
    await page.clock.install({ time: tonight.toJSDate() });
    await page.goto('/');
    if (where === 'dashboard') {
      await enterPin(page, person.pin);
      await expect(page.getByText(/^Hi, /)).toBeVisible();
    }
    await page.getByRole('button', { name: 'Room Availability' }).click();
    await expect(page.getByRole('button', { name: 'Office Room — In use' })).toBeVisible();

    const morning = tonight.plus({ days: 1 }).set({ hour: 9 });
    await book(morning, person, 10);
    await page.clock.fastForward(morning.diff(tonight).milliseconds);
    const office = page.getByRole('button', { name: 'Office Room — Free now' });
    await expect(office).toBeVisible();
    await office.click();
    await expect(page.getByRole('dialog').getByText(person.name)).toBeVisible();
  });
}

test('a lost reply to clock in and clock out still leaves one right shift, and the screen catches up', async ({ page }) => {
  const person = await seedPerson();
  await signIn(page, person);
  const lostIn = await loseReply(page, 'clockIn');
  await page.getByRole('button', { name: 'Admin', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Session in Progress' })).toBeVisible();
  expect(lostIn()).toBe(1);

  const lostOut = await loseReply(page, 'clockOut');
  await page.getByRole('button', { name: 'Clock Out', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Clock Out/ }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('Filed papers');
  await page.getByRole('dialog').getByRole('button', { name: /Clock Out|Save/ }).click();
  await expect(page.getByRole('heading', { name: 'Clock In', exact: true })).toBeVisible();
  expect(lostOut()).toBe(1);
  const entries = await entriesFor(person.id);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ notes: 'Filed papers', clockOutReason: 'manual_clock_out' });
});

test('with no connection, clocking in says so, saves nothing, and works once it is back', async ({ page }) => {
  const person = await seedPerson();
  await signIn(page, person);
  await page.route('**/us-central1/**', (route) => route.abort());
  await page.getByRole('button', { name: 'Teaching', exact: true }).click();
  await expect(page.getByText(/connection/i).first()).toBeVisible();
  expect(await entriesFor(person.id)).toHaveLength(0);
  await page.unroute('**/us-central1/**');
  await page.getByRole('button', { name: 'Teaching', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Session in Progress' })).toBeVisible();
  expect(await entriesFor(person.id)).toHaveLength(1);
});

test('a lost reply when adding an entry: trying again cannot pay the hours twice', async ({ page }) => {
  const owner = await seedPerson({ role: 'owner' });
  const person = await seedPerson();
  await seedStudent();
  await signIn(page, owner);
  await page.getByRole('button', { name: 'Admin Panel' }).click();
  await page.getByRole('button', { name: 'Add Entry' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add Manual Time Entry' });
  await dialog.getByLabel('Employee *').selectOption(person.id);
  await dialog.getByLabel('Type *').selectOption('admin');
  await dialog.getByLabel('Date *').fill(DateTime.now().setZone(ZONE).minus({ days: 1 }).toFormat('yyyy-MM-dd'));
  const lost = await loseReply(page, 'createManualEntry');
  await dialog.getByRole('button', { name: 'Create Entry' }).click();
  await expect(dialog.getByText(/connection/i)).toBeVisible();
  expect(lost()).toBe(1);
  await dialog.getByRole('button', { name: 'Create Entry' }).click();
  await expect(dialog.getByText(/overlaps an existing time entry/)).toBeVisible();
  expect(await entriesFor(person.id)).toHaveLength(1);
});
