'use strict';

// The roster's "why is / isn't this student being billed" sentence
// (classStates.explainEnrollmentBilling) must not promise something the
// billing run will not do. Exhaustive over the small state space, so no
// randomness is needed: each failing combination is a one-line reproduction.
//   node --test test/property/explain.property.test.js
//
// What the billing run really does (classBillingEngine.runBilling):
//   an enrollment is invoiced only when status is active|dropped, its own
//   billing flag is on, the studio switch is on, QuickBooks is connected and
//   its registration fee is paid or waived.

const test = require('node:test');
const assert = require('node:assert/strict');
const { explainEnrollmentBilling } = require('../../classStates');

const cls = {
  pricing: { model: 'per_session', amountCents: 4000 },
  billing: { frequency: 'weekly', timing: 'advance' }
};

const combos = [];
for (const status of ['waitlisted', 'pending_payment', 'active', 'dropped']) {
  for (const billingEnabled of [true, false]) {
    for (const feeStatus of [null, 'invoiced', 'paid', 'waived', 'void']) {
      for (const studioOn of [true, false]) {
        for (const connected of [true, false]) {
          combos.push({ status, billingEnabled, feeStatus, studioOn, connected });
        }
      }
    }
  }
}

const explain = ({ status, billingEnabled, feeStatus, studioOn, connected }) => explainEnrollmentBilling({
  cls,
  enrollment: { status, billingEnabled, billingSettledAt: null },
  fee: feeStatus ? { status: feeStatus } : null,
  feeInvoice: feeStatus === 'invoiced' ? { status: 'sent' } : null,
  settings: { classBillingEnabled: studioOn },
  quickbooksConnected: connected
});

const reallyBilled = (c) => (
  (c.status === 'active' || c.status === 'dropped')
  && c.billingEnabled && c.studioOn && c.connected
  && (c.feeStatus === 'paid' || c.feeStatus === 'waived')
);

test('explain: a not-blocked "billing" explanation is only given to students the run really bills', () => {
  const wrong = combos.filter((c) => {
    const result = explain(c);
    return result.code === 'billing' && !reallyBilled(c);
  });
  assert.deepEqual(
    wrong.map((c) => JSON.stringify(c)),
    [],
    'explanation says billing is working for students the run skips (e.g. an active student whose fee is only invoiced is told "Registration fee paid")'
  );
});

test('explain: "still invoiced when due" is never said about a dropped student whose own billing is off', () => {
  // (Studio-wide pauses and unsettled fees are temporary, so those combinations are not asserted.)
  const wrong = combos.filter((c) => {
    const result = explain(c);
    return result.code === 'dropped' && /still invoiced/.test(result.message) && !c.billingEnabled;
  });
  assert.deepEqual(
    wrong.map((c) => JSON.stringify(c)),
    [],
    'a dropped student with billing switched off is told their sessions are still invoiced when due'
  );
});
