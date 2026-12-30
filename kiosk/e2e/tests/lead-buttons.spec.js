import { test, expect } from '@playwright/test';
import { enterPin } from './helpers.js';
import { db, getDoc, seedPerson, unique } from './seed.js';

// Every button a lead card offers, stage by stage, on the Leads board.

const seedLead = async (fields = {}) => {
  const tag = unique();
  const lead = {
    contactName: `Lead Parent ${tag}`, contactPhone: '831-555-0100', contactEmail: `lead-${tag}@example.com`,
    studentName: `Lead Kid ${tag}`, studentGrade: '', subject: 'Math', status: 'new', reminderCount: 0,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...fields
  };
  const ref = await db().collection('leads').add(lead);
  return { id: ref.id, ...lead };
};

const openLeads = async (page, lead) => {
  const owner = await seedPerson({ role: 'owner' });
  await page.goto('/');
  await enterPin(page, owner.pin);
  await page.getByRole('button', { name: 'Client Intake' }).click();
  await page.getByRole('tab', { name: /^Leads/ }).click();
  await page.getByLabel('Search leads').fill(lead.contactName);
  await expect(page.getByText(lead.contactName).first()).toBeVisible();
};
const press = (page, name) => page.getByRole('button', { name, exact: true }).first().click();

test('Edit a lead: Cancel asks, Save Changes saves', async ({ page }) => {
  const lead = await seedLead();
  await openLeads(page, lead);
  await press(page, 'Edit');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Contact Phone').fill('831-555-0199');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await dialog.getByRole('button', { name: /^Save/ }).click();
  await expect.poll(async () => (await getDoc('leads', lead.id)).contactPhone).toBe('831-555-0199');
});

test('Schedule Tour stores the time that was picked', async ({ page }) => {
  const lead = await seedLead();
  await openLeads(page, lead);
  await press(page, 'Schedule Tour');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Tour Date & Time').fill('2099-03-04T15:30');
  await dialog.locator('button[type=submit]').click();
  await expect(page.getByText(`Tour scheduled for ${lead.contactName}.`)).toBeVisible();
  const saved = await getDoc('leads', lead.id);
  expect(saved.tourAt).toContain('2099-03-04T15:30');
  // The card shows a time a person can read, not the stored text.
  await expect(page.getByText('2099-03-04T15:30')).toHaveCount(0);
  await expect(page.getByText(/Tour: .*Mar 4.* 3:30 PM/)).toBeVisible();
  const event = await getDoc('calendarEvents', `lead_${lead.id}`);
  // 3:30 PM New York (the test setting) on that date is 20:30 UTC.
  expect(new Date(event.start).toISOString()).toBe('2099-03-04T20:30:00.000Z');
});

test('Mark as lost asks first, then Reactivate brings the lead back', async ({ page }) => {
  const lead = await seedLead();
  await openLeads(page, lead);
  await press(page, 'Mark as lost');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect((await getDoc('leads', lead.id)).status).toBe('new');
  await press(page, 'Mark as lost');
  await page.getByRole('dialog').getByRole('button').last().click();
  await expect.poll(async () => (await getDoc('leads', lead.id)).status).toBe('lost');
  await press(page, 'Reactivate');
  await page.getByRole('dialog', { name: 'Reactivate lead?' }).getByRole('button', { name: 'Reactivate' }).click();
  await expect.poll(async () => (await getDoc('leads', lead.id)).status).toBe('new');
});

test('phone script: Edit, Cancel and Save', async ({ page }) => {
  const owner = await seedPerson({ role: 'owner' });
  await page.goto('/');
  await enterPin(page, owner.pin);
  await page.getByRole('button', { name: 'Client Intake' }).click();
  const before = (await getDoc('settings', 'appSettings')).leadPhoneScript;
  await press(page, 'Edit');
  const text = page.getByRole('textbox').first();
  await text.fill('Say hello and ask for the grade.');
  await press(page, 'Cancel');
  await page.getByRole('button', { name: 'Discard' }).click();
  await press(page, 'Edit');
  await text.fill('Say hello and ask for the grade.');
  await page.getByRole('button', { name: /^Save/ }).first().click();
  await expect.poll(async () => (await getDoc('settings', 'appSettings')).leadPhoneScript)
    .toBe('Say hello and ask for the grade.');
  const { FieldValue } = await import('node:module').then(({ createRequire }) => (
    createRequire(import.meta.url)('firebase-admin/firestore')));
  await db().collection('settings').doc('appSettings').update({ leadPhoneScript: before ?? FieldValue.delete() });
});

test('Mark Scheduled: needs a tutor and a time, and Cancel asks before dropping them', async ({ page }) => {
  const tutor = await seedPerson({ isTutor: true });
  const lead = await seedLead({ status: 'tour_scheduled', tourAt: '2099-03-04T15:30' });
  await openLeads(page, lead);
  await press(page, 'Mark Scheduled');
  const dialog = page.getByRole('dialog', { name: 'Mark Scheduled' });
  await dialog.getByLabel('Tutor').selectOption(tutor.id);
  await dialog.locator('button[type=submit]').click();
  // No time picked, so the browser stops it and nothing changes.
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('dialog', { name: 'Discard selection?' }).getByRole('button', { name: 'Discard' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await getDoc('leads', lead.id)).status).toBe('tour_scheduled');
});

test('Log Alternate Payment saves the note and shows it on a scheduled lead', async ({ page }) => {
  const lead = await seedLead({
    status: 'scheduled', scheduledTutor: 'Pat Tutor', scheduledAt: '2099-03-05T16:00', waiverSigned: true
  });
  await openLeads(page, lead);
  await expect(page.getByText(/Tutor: Pat Tutor · .*Mar 5.* 4:00 PM/)).toBeVisible();
  await press(page, 'Log Alternate Payment');
  const dialog = page.getByRole('dialog', { name: 'Log Alternate Payment' });
  await dialog.getByLabel('Note').fill('Pays by check');
  await dialog.getByRole('button', { name: 'Save Note' }).click();
  await expect(page.getByText('Alternate payment: Pays by check', { exact: false })).toBeVisible();
  expect(await getDoc('families', lead.contactEmail)).toMatchObject({
    paymentMethodStatus: 'declined_note', paymentDeclinedNote: 'Pays by check'
  });
});
