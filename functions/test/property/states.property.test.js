'use strict';

// Random walks over the enrollment / invoice state machines (classStates.js).
//   node --test test/property/states.property.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const states = require('../../classStates');
const { makeRng } = require('./prng');

const BASE_SEED = Number(process.env.PROP_SEED || 20261010);
const ITER = Number(process.env.PROP_ITER || 3000);
const E = states.ENROLLMENT_EVENTS;
const V = states.INVOICE_EVENTS;

test(`enrollment machine: seat / waitlist counters always equal the statuses (${ITER} walks)`, () => {
  for (let i = 0; i < ITER; i += 1) {
    const seed = BASE_SEED + 12000000 + i;
    const rng = makeRng(seed);
    const capacity = rng.chance(0.2) ? null : rng.int(1, 4);
    const students = Array.from({ length: rng.int(1, 8) }, () => ({ status: null, billingEnabled: rng.chance(0.8) }));
    let seats = 0;
    let waitlist = 0;
    const events = Object.values(E);

    for (let step = 0; step < 60; step += 1) {
      const student = rng.pick(students);
      const event = rng.pick(events);
      const ctx = {
        seatAvailable: capacity === null || seats < capacity,
        billingEnabled: student.billingEnabled,
        feeState: rng.pick(['none', 'invoiced', 'paid', 'waived', 'void'])
      };
      let next;
      try {
        next = states.transitionEnrollmentStatus(student.status, event, ctx);
      } catch (error) {
        assert.ok(error instanceof states.InvalidTransition, `seed=${seed} unexpected ${error}`);
        continue;
      }
      // Counter deltas agree with the holdsSeat definition.
      const before = Number(states.holdsSeat(student.status));
      const after = Number(states.holdsSeat(next.status));
      assert.equal(next.seatDelta, after - before, `seed=${seed} ${student.status} -${event}-> ${next.status}`);
      assert.equal(
        next.waitlistDelta,
        Number(next.status === 'waitlisted') - Number(student.status === 'waitlisted'),
        `seed=${seed} waitlist`
      );
      seats += next.seatDelta;
      waitlist += next.waitlistDelta;
      if (event === E.BILLING_ENABLED) student.billingEnabled = true;
      if (event === E.BILLING_DISABLED) student.billingEnabled = false;
      student.status = next.status;

      assert.ok(capacity === null || seats <= capacity, `seed=${seed} over capacity`);
      assert.equal(seats, students.filter((s) => states.holdsSeat(s.status)).length, `seed=${seed}`);
      assert.equal(waitlist, students.filter((s) => s.status === 'waitlisted').length, `seed=${seed}`);
      // Nobody is ever waitlisted while a seat is free *at enrollment time* (promotion is manual, so
      // only check the entry transition).
      if (event === E.ENROLL && next.status === 'waitlisted') assert.equal(ctx.seatAvailable, false, `seed=${seed}`);
      // Billing off never leaves a student awaiting a fee.
      if (!student.billingEnabled) {
        assert.notEqual(student.status, 'pending_payment', `seed=${seed} billing off but awaiting fee`);
      }
    }
  }
});

test(`invoice machine: terminal states stay terminal and every walk ends in a legal state (${ITER} walks)`, () => {
  const events = Object.values(V);
  for (let i = 0; i < ITER; i += 1) {
    const seed = BASE_SEED + 13000000 + i;
    const rng = makeRng(seed);
    let status = 'pending';
    let sendAttempts = 0;
    for (let step = 0; step < 40; step += 1) {
      const event = rng.pick(events);
      let next;
      try {
        next = states.transitionInvoiceStatus(status, event, {
          sendAttempts, hasQuickbooksInvoice: rng.chance(0.5)
        });
      } catch (error) {
        assert.ok(error instanceof states.InvalidTransition, `seed=${seed}`);
        continue;
      }
      if (status === 'paid' || status === 'void') {
        assert.fail(`seed=${seed}: ${status} -${event}-> ${next.status} (terminal state left)`);
      }
      assert.ok(states.INVOICE_STATUSES.includes(next.status), `seed=${seed}`);
      sendAttempts = next.resetSendAttempts ? 0 : sendAttempts + next.sendAttemptsDelta;
      if (event === V.SEND_FAILED) assert.ok(sendAttempts <= states.MAX_SEND_ATTEMPTS, `seed=${seed}`);
      status = next.status;
    }
  }
});
