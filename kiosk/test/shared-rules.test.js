// Keeps numbers and rules in one place. Each rule names something that must
// come from functions/shared, and the few files still allowed to do it their
// own way. `left` may only shrink: when a file is cleaned up, lower it here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const list = (dir) => readdirSync(root + dir, { withFileTypes: true }).flatMap((item) => {
  const path = `${dir}/${item.name}`;
  if (item.isDirectory()) return ['node_modules', 'test', 'shared'].includes(item.name) ? [] : list(path);
  return /\.(js|jsx|mjs)$/.test(item.name) ? [path] : [];
});
// Comments may talk about the old way.
const code = (path) => readFileSync(root + path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
const files = [...list('src'), ...list('functions')].map((path) => ({ path, text: code(path) }));

const RULES = [
  { name: 'a time zone typed into the code', find: /['"]America\/\w+['"]/g, use: 'businessZone (shared/time-zone.mjs)' },
  { name: "the device's own time zone", find: /resolvedOptions\(\)\.timeZone/g, use: 'businessZone (shared/time-zone.mjs)' },
  { name: 'turning milliseconds into hours', find: /\/ ?(3600000|36e5)/g, use: 'entryHours (shared/hours.mjs)',
    left: { 'src/pages/Dashboard.jsx': 1 } }, // the running timer
  { name: 'rounding hours', find: /\broundHours\b|roundToNearest15|\* 4\) \/ 4/g, use: 'entryHours (shared/hours.mjs)' },
  { name: 'adding up hours', find: /[hH]ours \+= /g, use: 'summarizeHours (shared/payroll.mjs)' },
  { name: 'hours as text', find: /[hH]ours\)?\.toFixed\(/g, use: 'hoursText (shared/format.mjs)' },
  { name: 'dollars as text', find: /\$\{?[^\n]*\.toFixed\(2\)|[aA]mount\)?\.toFixed\(/g, use: 'formatUsd (shared/money.mjs)' },
  { name: 'hours times a rate', find: /[hH]ours \* \w*\.?rate|\* \w+\.rate\b/g, use: 'sessionCents (shared/tutoring-bill.mjs)' },
  { name: 'pay period default dates', find: /['"]2025-01-26['"]/g, use: 'DEFAULT_PAY_PERIOD_START (shared/pay-period.mjs)' },
  { name: 'the auto clock out rule in words', find: /12 hours or at|12-hour limit/g, use: 'AUTO_CLOCK_OUT_RULE (shared/hours.mjs)' }
];

for (const rule of RULES) {
  test(`only the shared files do this: ${rule.name}`, () => {
    const found = Object.fromEntries(files
      .map(({ path, text }) => [path, (text.match(rule.find) || []).length])
      .filter(([, count]) => count > 0));
    assert.deepEqual(found, rule.left || {}, `Use ${rule.use}. If a listed count went down, lower it here.`);
  });
}
