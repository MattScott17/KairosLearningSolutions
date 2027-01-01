'use strict';

// Families with more than one parent, students who were renamed or left, and
// a new person who has the old name of somebody else.

const test = require('node:test');
const assert = require('node:assert/strict');
const { DateTime } = require('luxon');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('family and account tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');

  const ZONE = 'America/Los_Angeles';
  const OWNER_PIN = '4321';
  const owner = (data = {}) => ({ adminPin: OWNER_PIN, ...data });

  let ipCounter = 0;
  const raw = () => {
    ipCounter += 1;
    return { ip: `10.88.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, headers: {} };
  };
  const call = (name, data) => fns[name].run({ data, rawRequest: raw() });
  const read = async (path) => (await db.doc(path).get()).data();

  const seed = async () => {
    await clearDatabase();
    await db.doc(`pins/${OWNER_PIN}`).set({ userId: 'owner1' });
    await db.doc('users/owner1').set({ isActive: true, role: 'owner', name: 'Jackie Owner' });
    await db.doc('settings/appSettings').set({ timezone: ZONE });
  };

  // Mom is the family; Dad has his own login to the same family.
  const seedTwoParents = async () => {
    await seed();
    await db.doc('students/ava').set({ name: 'Ava Lee', isActive: true });
    await db.doc('families/mom@example.com').set({
      contactName: 'Mom Lee', knownStudentIds: ['ava'], extraParentEmails: ['dad@example.com'], quickbooksCustomerId: '77'
    });
    await db.doc('parentLogins/dad@example.com').set({ familyEmail: 'mom@example.com' });
    const day = (n) => DateTime.now().setZone(ZONE).plus({ days: n }).toISODate();
    await db.doc('classes/art1').set({
      name: 'Art', subject: 'Art', status: 'open', startDate: day(7), endDate: day(60), capacity: 10, seatsTaken: 0, waitlistCount: 0,
      cancelledDates: [], schedule: { weekdays: [1, 3], startTime: '15:00', endTime: '16:00' },
      pricing: { model: 'flat', amountCents: 10000 }, billing: { mode: 'upfront' }
    });
  };
  const signUp = (email, studentName = 'Ava Lee') => call('submitRegistration', { email, contactName: 'Dad Lee', studentName, classIds: ['art1'] });
  const requests = async () => (await call('listRegistrationRequests', owner())).requests;

  test('the second parent signing up is recognised as the same family', async () => {
    await seedTwoParents();
    await signUp('Dad@Example.com');
    const [request] = await requests();
    assert.equal(request.reason, 'awaiting_approval');
    assert.deepEqual(request.knownStudents, [{ id: 'ava', name: 'Ava Lee' }]);
    await call('resolveRegistrationRequest', owner({ requestId: request.id, action: 'approve', studentId: 'ava' }));
    const [enrollment] = (await db.collection('enrollments').get()).docs;
    assert.equal(enrollment.data().familyEmail, 'mom@example.com');
    assert.equal((await db.doc('families/dad@example.com').get()).exists, false);
  });

  test('staff enrolling with the second parent\'s email bills the one family', async () => {
    await seedTwoParents();
    await call('enrollStudent', owner({ classId: 'art1', studentId: 'ava', familyEmail: 'dad@example.com', contactName: 'Dad Lee' }));
    const [enrollment] = (await db.collection('enrollments').get()).docs;
    assert.equal(enrollment.data().familyEmail, 'mom@example.com');
    assert.equal((await db.collection('families').get()).size, 1);
  });

  test('a card on file counts for a lead booked by the second parent', async () => {
    await seedTwoParents();
    await db.doc('families/mom@example.com').update({ paymentMethodStatus: 'completed' });
    const { statuses } = await call('getFamilyPaymentStatus', owner({ pin: OWNER_PIN, emails: ['dad@example.com', 'mom@example.com'] }));
    assert.equal(statuses['dad@example.com'].status, 'completed');
    assert.equal(statuses['mom@example.com'].status, 'completed');
    await db.doc('leads/l1').set({ contactEmail: 'dad@example.com', contactName: 'Dad Lee', studentName: 'Ava Lee', status: 'scheduled' });
    await call('logAlternatePaymentMethod', owner({ leadId: 'l1', note: 'Pays by check' }));
    assert.equal((await read('families/mom@example.com')).paymentDeclinedNote, 'Pays by check');
    assert.equal((await db.doc('families/dad@example.com').get()).exists, false);
  });

  test('a parent the owner removed is a stranger again', async () => {
    await seedTwoParents();
    await db.doc('families/mom@example.com').update({ extraParentEmails: [] });
    await signUp('dad@example.com');
    assert.equal((await requests())[0].reason, 'unknown_email');
  });

  test('a renamed student is found by their new name, and one who left is not offered', async () => {
    await seed();
    await db.doc('families/pat@example.com').set({ contactName: 'Pat' });
    await db.doc('students/a').set({ name: 'Ava Stone', isActive: true });
    await db.doc('students/b').set({ name: 'Ben Lee', isActive: false });
    await db.doc('leads/l1').set({ contactEmail: 'pat@example.com', studentName: 'Ava Lee', linkedStudentId: 'a' });
    await db.doc('leads/l2').set({ contactEmail: 'pat@example.com', studentName: 'Ben Lee', linkedStudentId: 'b' });
    await signUp('pat@example.com', 'Ava Stone');
    const [request] = await requests();
    assert.notEqual(request.reason, 'unknown_student');
    assert.deepEqual(request.knownStudents, [{ id: 'a', name: 'Ava Stone' }]);
  });

  test('a new person can use a name somebody else was renamed from', async () => {
    await seed();
    await call('createAccount', { name: 'Sam Lee', pin: '5501', deviceId: 'd1' });
    await call('updateAccountName', owner({ accountId: 'sam_lee', name: 'Samuel Lee' }));
    const created = await call('createAccount', { name: 'Sam Lee', pin: '5502', deviceId: 'd2' });
    assert.notEqual(created.id, 'sam_lee');
    assert.equal((await read('users/sam_lee')).name, 'Samuel Lee');
    assert.equal((await call('loginWithPin', { pin: '5501', deviceId: 'd1' })).name, 'Samuel Lee');
    assert.equal((await call('loginWithPin', { pin: '5502', deviceId: 'd2' })).id, created.id);
    // Turned off is still turned off: only an owner brings an account back.
    await call('deactivateAccount', owner({ userId: created.id }));
    await assert.rejects(call('createAccount', { name: 'sam lee', pin: '5503', deviceId: 'd3' }), /Ask an owner/);
  });
}
