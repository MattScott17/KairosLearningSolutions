'use strict';

// While CARD_PAGE_READY is false, booking a family must not email the parent
// the unproven "add a payment method" link. Every other email still goes out.
// When the switch is turned on, change the expectations here with it.

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support');

if (!S.EMULATOR) {
  test('card page switch (skipped: Firestore emulator not running)', { skip: 'run via npm run test:security' }, () => {});
} else {
  const fns = S.loadFunctions();
  const call = S.makeCaller(fns);
  const { db } = S;
  const auth = { adminPin: S.OWNER_PIN };
  const booking = { scheduledTutor: 'Ms. Rivera', scheduledTutorId: 'tutor1', scheduledAt: '2099-03-04T15:30' };

  const seedLead = async (status) => {
    await S.seedBase({ extraSettings: { leadNotifyEmail: 'staff@example.com' } });
    await db.collection('secureSettings').doc('appSettings').set({ resendApiKey: 're_test_key' });
    await db.collection('leads').doc('lead1').set({
      status, contactName: 'Pat Lee', contactEmail: 'pat@example.com', contactPhone: '555-0100', studentName: 'Ava Lee'
    });
  };
  const emailsDuring = async (run) => {
    S.stubResend(true);
    const before = S.outbound.length;
    try {
      await run();
    } finally {
      S.stubResend(false);
    }
    return S.outbound.slice(before)
      .filter((o) => o.method === 'POST' && o.url.startsWith('https://api.resend.com/emails'))
      .map((o) => JSON.parse(o.body));
  };
  const assertNotAsked = async (emails) => {
    for (const mail of emails) assert.ok(!mail.html.includes('add-payment-method'), mail.subject);
    const family = (await db.collection('families').doc('pat@example.com').get()).data() || {};
    assert.equal(family.paymentMethodStatus ?? null, null, 'still "not asked", so the page can be sent later');
    assert.equal(family.paymentLinkToken ?? null, null);
  };

  test('confirming a session emails the parent and the tutor, but not the card link', async () => {
    await seedLead('waiver_sent');
    const emails = await emailsDuring(() => call('confirmLeadScheduling', { leadId: 'lead1', ...booking, scheduledTutorEmail: 'tutor@example.com', ...auth }));
    assert.deepEqual(emails.map((mail) => mail.to[0]).sort(), ['pat@example.com', 'tutor@example.com']);
    await assertNotAsked(emails);
  });

  test('marking a family scheduled tells the office, and does not email the parent', async () => {
    await seedLead('waiver_sent');
    const emails = await emailsDuring(() => call('markLeadScheduled', { leadId: 'lead1', ...booking, ...auth }));
    assert.deepEqual(emails.map((mail) => mail.to[0]), ['staff@example.com']);
    await assertNotAsked(emails);
  });

  test('asking every scheduled family at once is refused and sends nothing', async () => {
    await seedLead('scheduled');
    const emails = await emailsDuring(() => assert.rejects(
      call('backfillPaymentMethodRequests', auth), (error) => error.code === 'failed-precondition'
    ));
    assert.equal(emails.length, 0);
    await assertNotAsked(emails);
  });
}
