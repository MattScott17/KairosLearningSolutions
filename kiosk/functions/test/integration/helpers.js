'use strict';

// Shared fixtures for the Firestore-emulator integration tests. These only
// run under `npm run test:integration` (firebase emulators:exec sets
// FIRESTORE_EMULATOR_HOST); otherwise every test is skipped, loudly.

const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const crypto = require('crypto');
const money = require('../../money');
const { QuickbooksError } = require('../../quickbooksClient');

const EMULATOR = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

let db = null;
if (EMULATOR) {
  // Same no-options initialization index.js uses, so the callable tests can
  // load index.js in the same process without a config conflict.
  process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo-kairos';
  if (getApps().length === 0) initializeApp();
  db = getFirestore();
}

// Wipes the emulator so a test that scans the whole database (the billing
// run) only sees its own data. Files run serially (--test-concurrency=1).
const clearDatabase = async () => {
  const response = await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-kairos/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  if (!response.ok) throw new Error(`Could not clear the emulator (${response.status}).`);
};

const uid = (prefix = 'id') => `${prefix}${crypto.randomBytes(5).toString('hex')}`;

const makeClock = (startIso = '2026-10-10T12:00:00.000Z') => {
  let now = startIso;
  return { clock: () => now, set: (value) => { now = value; }, advanceMinutes: (minutes) => {
    now = new Date(Date.parse(now) + minutes * 60000).toISOString();
  } };
};

// A class value in the shape validateClassInput produces.
const makeClassValue = (overrides = {}) => ({
  name: 'Writing Lab',
  description: '',
  subject: '',
  gradeMin: null,
  gradeMax: null,
  instructorId: null,
  roomId: null,
  schedule: { weekdays: [2, 4], startTime: '15:30', endTime: '16:30' },
  startDate: '2026-10-13',
  endDate: '2026-11-12',
  capacity: 10,
  status: 'open',
  term: null,
  registrationFeeTier: null,
  pricing: { model: 'per_session', amountCents: 4000 },
  billing: { frequency: 'weekly', timing: 'advance' },
  ...overrides
});

// An in-memory QuickBooks that behaves like the real client interface,
// including `requestid` de-duplication, and lets tests inject failures.
const makeFakeQuickbooks = () => {
  const invoices = new Map();
  const byRequest = new Map();
  const failures = { createInvoice: [], sendInvoice: [] };
  const skew = [];
  const brokenStatusIds = new Set();
  const counters = { created: 0, sent: 0, nextId: 100 };

  const fake = {
    invoices,
    counters,
    failNext(method, error) {
      failures[method].push(error);
    },
    pay(id) {
      invoices.get(String(id)).balanceCents = 0;
    },
    voidInvoice(id) {
      const invoice = invoices.get(String(id));
      invoice.totalCents = 0;
      invoice.balanceCents = 0;
    },
    remove(id) {
      invoices.delete(String(id));
    },
    tamperTotal(id, totalCents) {
      invoices.get(String(id)).totalCents = totalCents;
    },
    // The next invoice QuickBooks creates has a different total than asked.
    skewNextTotal(extraCents) {
      skew.push(extraCents);
    },
    // Reading this invoice's status always fails (e.g. a deleted invoice).
    breakStatusFor(id) {
      brokenStatusIds.add(String(id));
    },
    async ensureItem(name) {
      return `item-${name}`;
    },
    async createInvoice({ body, requestId }) {
      if (failures.createInvoice.length > 0) throw failures.createInvoice.shift();
      if (byRequest.has(requestId)) return byRequest.get(requestId);
      const totalCents = body.Line.reduce(
        (sum, line) => sum + money.dollarsNumberToCents(line.Amount),
        0
      ) + (skew.length > 0 ? skew.shift() : 0);
      counters.nextId += 1;
      const created = {
        id: String(counters.nextId),
        docNumber: String(counters.nextId),
        totalCents,
        balanceCents: totalCents,
        emailStatus: 'NotSet',
        body
      };
      invoices.set(created.id, created);
      byRequest.set(requestId, {
        id: created.id, docNumber: created.docNumber, totalCents, balanceCents: totalCents
      });
      counters.created += 1;
      return byRequest.get(requestId);
    },
    async findInvoiceByNote(note) {
      const found = [...invoices.values()].find((invoice) => invoice.body.PrivateNote === note && invoice.totalCents > 0);
      return found ? {
        id: found.id, docNumber: found.docNumber, totalCents: found.totalCents, customerId: found.body.CustomerRef.value
      } : null;
    },
    async sendInvoice(id) {
      if (failures.sendInvoice.length > 0) throw failures.sendInvoice.shift();
      const invoice = invoices.get(String(id));
      invoice.emailStatus = 'EmailSent';
      counters.sent += 1;
      return { emailStatus: 'EmailSent' };
    },
    async getInvoiceLink(id) {
      return `https://pay.test/${id}`;
    },
    async getInvoiceStatuses(ids) {
      const map = new Map();
      for (const id of ids) {
        const invoice = invoices.get(String(id));
        if (invoice) {
          map.set(String(id), {
            id: String(id), totalCents: invoice.totalCents, balanceCents: invoice.balanceCents, emailStatus: invoice.emailStatus
          });
        }
      }
      return map;
    },
    async getInvoiceStatus(id) {
      if (brokenStatusIds.has(String(id))) throw new QuickbooksError('validation', 'Object Not Found');
      const invoice = invoices.get(String(id));
      return invoice
        ? { id: String(id), totalCents: invoice.totalCents, balanceCents: invoice.balanceCents, emailStatus: invoice.emailStatus }
        : null;
    }
  };
  return fake;
};

const transient = (message = 'boom') => new QuickbooksError('transient', message);
const validation = (message = 'bad request') => new QuickbooksError('validation', message);

module.exports = {
  EMULATOR,
  db,
  clearDatabase,
  uid,
  makeClock,
  makeClassValue,
  makeFakeQuickbooks,
  transient,
  validation
};
