'use strict';

// Parent login groundwork: a signed-in parent is matched to exactly one
// family by their verified email, a family can have extra parent logins,
// and only an owner can manage them. Firebase Auth is simulated by passing
// request.auth the way the Functions runtime does after verifying an ID
// token; no real sign-in happens here.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EMULATOR, db, clearDatabase } = require('./helpers');

if (!EMULATOR) {
  test('parent login tests (skipped: Firestore emulator not running)', { skip: 'run via npm run test:integration' }, () => {});
} else {
  process.env.GCLOUD_PROJECT = 'demo-kairos';
  process.env.QUICKBOOKS_TOKEN_ENCRYPTION_KEY = 'test-secret-key';
  const fns = require('../../index.js');

  const OWNER_PIN = '4321';
  const EMPLOYEE_PIN = '1234';
  let ipCounter = 0;
  const raw = () => { ipCounter += 1; return { ip: `10.88.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`, headers: {} }; };

  const { getAuth } = require('firebase-admin/auth');
  // A real (emulated) Auth user must exist: getAuthorizedParent looks the
  // account up to refuse password accounts.
  const ensureUser = async (uid, email, { password } = {}) => {
    try { await getAuth().deleteUser(uid); } catch { /* not there yet */ }
    await getAuth().createUser({ uid, email, emailVerified: true, ...(password ? { password } : {}) });
  };
  const asParent = async (email, { verified = true, uid = `uid-${email.toLowerCase()}`, password } = {}) => {
    await ensureUser(uid, email.toLowerCase(), { password });
    return fns.getParentAccess.run({ data: {}, rawRequest: raw(), auth: { uid, token: { email, email_verified: verified } } });
  };
  const owner = (name, data, pin = OWNER_PIN) => fns[name].run({ data: { adminPin: pin, ...data }, rawRequest: raw() });

  const expectCode = async (promise, code) => {
    await assert.rejects(promise, (error) => {
      assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`);
      return true;
    });
  };

  const seed = async () => {
    await clearDatabase();
    await db.collection('pins').doc(OWNER_PIN).set({ userId: 'owner1' });
    await db.collection('users').doc('owner1').set({ role: 'owner', isActive: true, name: 'Jackie Owner' });
    await db.collection('pins').doc(EMPLOYEE_PIN).set({ userId: 'sam_tutor' });
    await db.collection('users').doc('sam_tutor').set({ role: 'employee', isActive: true, name: 'Sam Tutor' });
    await db.collection('families').doc('mom@example.com').set({ contactName: 'Mom Lee', quickbooksCustomerId: 'QB-1' });
    await db.collection('families').doc('other@example.com').set({ contactName: 'Other Family' });
  };

  test('the family email signs in to its own family', async () => {
    await seed();
    assert.deepEqual(await asParent('Mom@Example.com'), { linked: true, signedInAs: 'mom@example.com', isPrimary: true });
  });

  test('an account with a password is refused, even for the right email (email links only)', async () => {
    await seed();
    await assert.rejects(asParent('mom@example.com', { password: 'secret123' }), (error) => {
      assert.equal(error.code, 'permission-denied');
      assert.match(error.message, /emailed link/);
      return true;
    });
  });

  test('an Auth account that does not exist is refused', async () => {
    await seed();
    await assert.rejects(fns.getParentAccess.run({
      data: {}, rawRequest: raw(), auth: { uid: 'ghost', token: { email: 'mom@example.com', email_verified: true } }
    }), (error) => error.code === 'unavailable');
  });

  test('no sign-in, an unverified email, or an unknown email gets nothing', async () => {
    await seed();
    await expectCode(fns.getParentAccess.run({ data: {}, rawRequest: raw() }), 'unauthenticated');
    await expectCode(asParent('mom@example.com', { verified: false }), 'permission-denied');
    await expectCode(asParent('stranger@example.com'), 'permission-denied');
    // A family email sent in the request body is ignored.
    await expectCode(fns.getParentAccess.run({
      data: { familyEmail: 'mom@example.com' }, rawRequest: raw(),
      auth: { uid: 'uid-stranger@example.com', token: { email: 'stranger@example.com', email_verified: true } }
    }), 'permission-denied');
  });

  test('an owner can add a second parent, who then signs in to the same family', async () => {
    await seed();
    const saved = await owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: [' Dad@Example.com ', 'dad@example.com', 'mom@example.com', ''] });
    assert.deepEqual(saved.extraParentEmails, ['dad@example.com']);
    assert.deepEqual(await asParent('dad@example.com'), { linked: true, signedInAs: 'dad@example.com', isPrimary: false });
    // Other family data is untouched by the merge write.
    assert.equal((await db.doc('families/mom@example.com').get()).data().quickbooksCustomerId, 'QB-1');
    assert.deepEqual((await owner('listFamilyParentEmails', { familyEmail: 'mom@example.com' })).extraParentEmails, ['dad@example.com']);
  });

  test('removing a parent ends their access', async () => {
    await seed();
    await owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: ['dad@example.com', 'grandma@example.com'] });
    await owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: ['grandma@example.com'] });
    await expectCode(asParent('dad@example.com'), 'permission-denied');
    assert.equal((await db.doc('parentLogins/dad@example.com').get()).exists, false);
    assert.equal((await asParent('grandma@example.com')).linked, true);
  });

  test('a stale login index entry does not grant access once the family no longer lists the email', async () => {
    await seed();
    await db.doc('parentLogins/dad@example.com').set({ familyEmail: 'mom@example.com' });
    await expectCode(asParent('dad@example.com'), 'permission-denied');
  });

  test('one email can never belong to two families', async () => {
    await seed();
    await owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: ['dad@example.com'] });
    await expectCode(owner('setFamilyParentEmails', { familyEmail: 'other@example.com', parentEmails: ['dad@example.com'] }), 'already-exists');
    await expectCode(owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: ['other@example.com'] }), 'already-exists');
    assert.deepEqual((await db.doc('families/other@example.com').get()).data().extraParentEmails, undefined);
  });

  test('two owners adding the same email to different families at once: only one wins', async () => {
    await seed();
    const results = await Promise.allSettled([
      owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: ['shared@example.com'] }),
      owner('setFamilyParentEmails', { familyEmail: 'other@example.com', parentEmails: ['shared@example.com'] })
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const login = (await db.doc('parentLogins/shared@example.com').get()).data();
    const winner = (await db.doc(`families/${login.familyEmail}`).get()).data();
    assert.deepEqual(winner.extraParentEmails, ['shared@example.com']);
  });

  test('only owners manage parent emails, with sane limits', async () => {
    await seed();
    await expectCode(owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: ['dad@example.com'] }, EMPLOYEE_PIN), 'permission-denied');
    await expectCode(owner('listFamilyParentEmails', { familyEmail: 'mom@example.com' }, EMPLOYEE_PIN), 'permission-denied');
    await expectCode(owner('setFamilyParentEmails', { familyEmail: 'nobody@example.com', parentEmails: [] }), 'not-found');
    await expectCode(owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: 'dad@example.com' }), 'invalid-argument');
    await expectCode(owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: ['not-an-email'] }), 'invalid-argument');
    await expectCode(owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: ['a@x.co', 'b@x.co', 'c@x.co', 'd@x.co'] }), 'invalid-argument');
    await expectCode(owner('setFamilyParentEmails', { familyEmail: 'mom@example.com', parentEmails: ['__a@b.co__'] }), 'invalid-argument');
  });
}
