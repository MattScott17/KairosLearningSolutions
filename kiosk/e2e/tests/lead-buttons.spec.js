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

// The test copy has no email key, so every send fails. The screen has to say so
// and the lead must not look like the family was emailed.
test('Send Waiver and Resend: a failed email says so and the lead stays put', async ({ page }) => {
  const lead = await seedLead();
  await openLeads(page, lead);
  await press(page, 'Send Waiver');
  await expect(page.getByText('Resend API key is not configured in Settings.', { exact: false }).first()).toBeVisible();
  expect((await getDoc('leads', lead.id)).status).toBe('new');

  for (const status of ['waiver_sent', 'tour_scheduled', 'scheduled']) {
    await db().collection('leads').doc(lead.id).update({ status, waiverSigned: false });
    await page.getByRole('button', { name: 'Refresh' }).click();
    await press(page, 'Resend Waiver Link');
    await expect(page.getByText('Resend API key is not configured in Settings.', { exact: false }).first()).toBeVisible();
    expect((await getDoc('leads', lead.id)).status).toBe(status);
    if (status !== 'scheduled') {
      await press(page, 'Mark as lost');
      await page.getByRole('dialog').getByRole('button', { name: 'Mark as lost' }).click();
      await expect.poll(async () => (await getDoc('leads', lead.id)).status).toBe('lost');
    }
  }
});

test('Mark Scheduled books the session, then the card form opens and can be closed', async ({ page }) => {
  const tutor = await seedPerson({ isTutor: true });
  const lead = await seedLead({ status: 'waiver_sent' });
  await openLeads(page, lead);
  await press(page, 'Mark Scheduled');
  const dialog = page.getByRole('dialog', { name: 'Mark Scheduled' });
  await expect(dialog.getByText('has NOT been marked signed yet', { exact: false })).toBeVisible();
  await dialog.getByLabel('Tutor').selectOption(tutor.id);
  await dialog.getByLabel('Session Date & Time').fill('2099-03-05T16:00');
  await dialog.locator('button[type=submit]').click();
  await expect(page.getByText(`${lead.contactName} scheduled with ${tutor.name}.`)).toBeVisible();
  expect(await getDoc('leads', lead.id)).toMatchObject({ status: 'scheduled', scheduledTutorId: tutor.id, scheduledAt: '2099-03-05T16:00' });
  expect(await getDoc('calendarEvents', `lead_${lead.id}`)).toMatchObject({ assignedUserId: tutor.id, visibility: 'personal' });

  const cardForm = page.getByRole('dialog', { name: 'Enter Card by Phone' });
  await expect(cardForm).toBeVisible();
  await cardForm.getByRole('radio', { name: /bank/i }).click();
  await cardForm.getByRole('textbox').first().fill('Someone Else');
  await cardForm.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('dialog', { name: 'Discard payment entry?' }).getByRole('button', { name: 'Discard' }).click();
  await expect(cardForm).toHaveCount(0);
  await press(page, 'Enter Card by Phone');
  await expect(cardForm).toBeVisible();
  await cardForm.getByRole('button', { name: 'Cancel' }).click();
  await press(page, 'Email Payment Link');
  await expect(page.getByText('Resend API key is not configured in Settings.', { exact: false }).first()).toBeVisible();
  expect((await getDoc('families', lead.contactEmail)).paymentMethodStatus ?? null).toBeNull();
});

test('Edit Lead saves every field', async ({ page }) => {
  const lead = await seedLead();
  await openLeads(page, lead);
  await press(page, 'Edit');
  const dialog = page.getByRole('dialog', { name: 'Edit Lead' });
  const next = { contactName: `${lead.contactName} Jr`, contactEmail: `x${lead.contactEmail}`, studentName: 'Nuñez Kid', studentDob: '2015-02-03', studentGrade: '4th' };
  await dialog.locator('#edit-lead-contact-name').fill(next.contactName);
  await dialog.locator('#edit-lead-contact-email').fill(next.contactEmail);
  await dialog.locator('#edit-lead-student-name').fill(next.studentName);
  await dialog.locator('input[type=date]').fill(next.studentDob);
  await dialog.locator('#edit-lead-student-grade').fill(next.studentGrade);
  await dialog.getByRole('button', { name: /^Save/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(await getDoc('leads', lead.id)).toMatchObject(next);
});

test('New Lead: every field, pick a tutor, then confirm the session', async ({ page }) => {
  const owner = await seedPerson({ role: 'owner' });
  const tutor = await seedPerson({ isTutor: true });
  await db().collection('tutorAvailability').doc(tutor.id).set({
    employeeId: tutor.id, subjects: [{ subject: 'Reading', gradeMin: 'K', gradeMax: '12th' }],
    weeklyAvailability: { mon: [], tue: [16], wed: [], thu: [], fri: [], sat: [], sun: [] }
  });
  const tag = unique();
  await page.goto('/');
  await enterPin(page, owner.pin);
  await page.getByRole('button', { name: 'Client Intake' }).click();
  const field = (name) => page.locator(`#intake-${name}`);
  const typed = { 'contact-name': `Full Parent ${tag}`, 'contact-phone': '831-555-0111', 'contact-email': `full-${tag}@example.com`, 'student-name': `Full Kid ${tag}`, 'student-dob': '2016-05-06', 'student-grade': '3rd', reason: 'Falling behind', notes: 'Chapter books' };
  for (const [id, value] of Object.entries(typed)) await field(id).fill(value);
  await field('subject').selectOption('Reading');
  await page.getByLabel('Availability day').selectOption('tue');
  await page.getByLabel('Availability time').selectOption('16');
  const pick = page.getByRole('button', { name: new RegExp(`^${tutor.name}`) });
  await pick.click();
  await expect(page.getByText(`Will tentatively book with ${tutor.name}`, { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await pick.press('Enter');
  await page.getByRole('button', { name: /^Add Lead & Send Waiver/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Confirm Session With Tutor' });
  await expect(dialog).toBeVisible();
  const [lead] = (await db().collection('leads').where('contactName', '==', typed['contact-name']).get()).docs;
  expect(lead.data()).toMatchObject({
    contactPhone: typed['contact-phone'], contactEmail: typed['contact-email'], studentName: typed['student-name'],
    studentDob: typed['student-dob'], studentGrade: '3rd', subject: 'Reading', reason: 'Falling behind', notes: 'Chapter books'
  });
  // Next Tuesday at 4 PM, whatever day the test runs.
  const at = lead.data().tentativeAt;
  expect(at).toMatch(/T16:00$/);
  expect(new Date(`${at}:00Z`).getUTCDay()).toBe(2);

  await dialog.getByRole('button', { name: 'Edit', exact: true }).click();
  await dialog.getByLabel('Session Date & Time').fill('2099-03-05T17:00');
  await dialog.getByRole('button', { name: 'Done Editing' }).click();
  await expect(dialog.getByText(/Mar 5.*5:00 PM/).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Close (leave unconfirmed)' }).click();
  await page.getByRole('dialog', { name: 'Discard changes?' }).getByRole('button', { name: 'Keep editing' }).click();
  await dialog.getByRole('button', { name: 'Confirm Session' }).click();
  await expect.poll(async () => (await getDoc('leads', lead.id)).status).toBe('scheduled');
  expect(await getDoc('leads', lead.id)).toMatchObject({ scheduledTutorId: tutor.id, scheduledAt: '2099-03-05T17:00' });
});
