import { test, expect } from '@playwright/test';
import { readFileSync, appendFileSync } from 'node:fs';
import { DateTime } from 'luxon';
import { enterPin } from './helpers.js';
import { db, seedEntry, seedPerson, seedStudent, unique } from './seed.js';

// A robot that taps and types at random, on every screen size staff use. It
// does not know what should happen; it only fails when something that should
// never happen does: a crash, a blank screen, broken words like "NaN", or a
// page wider than the screen. ROBOT_STEPS and ROBOT_SEED make longer or
// different runs; a failure prints its seed and last steps.
//
// Some runs also have bad internet: calls to the server are slow, never leave,
// or get done without the answer coming back. Once the internet is well again
// nothing may be left spinning.

const STEPS = Number(process.env.ROBOT_STEPS || 60);
const SEED = Number(process.env.ROBOT_SEED || 1);
const OUT = process.env.ROBOT_OUT; // write every finding here and keep going
const AXE = process.env.ROBOT_AXE && readFileSync(process.env.ROBOT_AXE, 'utf8');

const SIZES = {
  computer: { width: 1280, height: 800 },
  ipad: { width: 1024, height: 768 },
  phone: { width: 375, height: 667 }
};

const makeRandom = (seed) => {
  let state = (seed * 2654435761) >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const seedWorld = async () => {
  const tutor = await seedPerson({ isTutor: true });
  const kid = await seedStudent(`Kid O'Brien ${unique()}`);
  const noon = DateTime.now().setZone('America/New_York').minus({ days: 1 }).set({ hour: 12, minute: 0, second: 0, millisecond: 0 });
  const entry = { type: 'tutoring', studentId: kid.id, studentName: kid.name, totalHours: 1.5, billedHours: 1.5, clockOutReason: 'manual_clock_out' };
  await seedEntry(tutor, { ...entry, clockIn: noon.toUTC().toISO(), clockOut: noon.plus({ minutes: 90 }).toUTC().toISO(), notes: 'Fractions & "place value"' });
  await seedEntry(tutor, { ...entry, type: 'admin', studentId: null, studentName: null, billedHours: null, isAutoClockOut: true, autoClockOutReason: 'twelve_hour_limit', clockIn: noon.minus({ days: 2 }).toUTC().toISO(), clockOut: noon.minus({ days: 2 }).plus({ minutes: 90 }).toUTC().toISO() });
  await db().collection('leads').add({
    contactName: 'Pat Parent', contactEmail: 'pat@example.com', contactPhone: '831-555-0100', studentName: kid.name, linkedStudentId: kid.id, studentId: kid.id,
    subjects: ['Math'], preferredDays: [], status: 'new', source: 'phone', notes: '', createdAt: new Date().toISOString(), reminderCount: 0
  });
  return { tutor, kid };
};

// Broken output. "null" and "undefined" are checked as whole words.
const BROKEN = /\b(NaN|undefined|null|Invalid Date(Time)?)\b|\[object|\$-|INTERNAL|permission-denied/;

const badInternet = async (page, seed) => {
  const random = makeRandom(seed + 500);
  let well = false;
  let broke = 0;
  await page.route(/\/us-central1\//, async (route) => {
    const roll = random();
    if (well || roll > 0.5 || route.request().method() === 'OPTIONS') return route.continue();
    broke += 1;
    if (roll < 0.2) return route.abort('internetdisconnected');
    if (roll < 0.32) {
      await route.fetch().catch(() => {});
      return route.abort('connectionreset').catch(() => {});
    }
    await new Promise((resolve) => { setTimeout(resolve, 2500); });
    return route.continue().catch(() => {});
  });
  return () => { well = true; return broke; };
};

const SPINNING = /\b(?:\w+ing)(?: [\w’' ]{1,30})?(?:…|\.\.\.)/;

const robot = async (page, { seed, size, login, recover }) => {
  const random = makeRandom(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const steps = [];
  const problems = [];
  const say = (problem) => {
    if (OUT) { appendFileSync(OUT, `${JSON.stringify({ problem, size, seed, last: steps.slice(-6) })}\n`); return; }
    problems.push(problem);
  };
  page.on('pageerror', (error) => say(`crash: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && /^Warning|React|unique "key"|Maximum update/.test(message.text())) say(`warning: ${message.text().slice(0, 300)}`);
  });
  page.on('popup', (popup) => popup.close().catch(() => {}));
  page.on('dialog', (dialog) => dialog.accept().catch(() => {}));
  const seenScreens = new Set();
  let broken = '';
  let wide = '';

  const typed = (type) => {
    const day = DateTime.now().plus({ days: Math.floor(random() * 30) - 15 });
    return {
      number: pick(['12', '0', '1.5', '99999']), email: pick(['a@b.co', 'not an email', '']), tel: pick(['8315550100', 'x']),
      date: day.toFormat('yyyy-MM-dd'), time: `${String(Math.floor(random() * 24)).padStart(2, '0')}:30`, 'datetime-local': day.toFormat("yyyy-MM-dd'T'15:30"),
      month: day.toFormat('yyyy-MM'), color: '#225533'
    }[type] ?? pick(['Renée Muñoz', '<b>Bob</b>', '12', '45.50', 'A very long name that keeps going and going so it has to wrap or be cut off', ' ', '', "D'Angelo"]);
  };

  for (let step = 0; step < STEPS && problems.length === 0; step += 1) {
    if (await page.getByRole('heading', { name: 'Enter your PIN' }).isVisible().catch(() => false)) {
      steps.push('sign in');
      await login().catch((error) => { if (!recover) throw error; });
      await page.waitForTimeout(1200);
    }
    const scope = page.locator('[role="dialog"]:visible').last();
    const root = (await scope.count()) ? scope : page;
    const things = root.locator('button:visible:enabled, input:visible:enabled, select:visible:enabled, textarea:visible:enabled, [role="tab"]:visible, summary:visible');
    const count = await things.count();
    if (count === 0) { await page.waitForTimeout(400); continue; }
    const thing = things.nth(Math.floor(random() * count));
    const info = await thing.evaluate((el) => ({
      tag: el.tagName, type: el.type, name: (el.getAttribute('aria-label') || el.innerText || el.labels?.[0]?.innerText || el.placeholder || el.id || '').trim().slice(0, 60)
    }), null, { timeout: 1000 }).catch(() => null);
    if (!info) continue;
    if (/Sign Out/i.test(info.name) && random() < 0.9) continue;
    steps.push(`${info.tag.toLowerCase()} ${info.name}`);
    try {
      if (info.tag === 'SELECT') {
        const values = await thing.locator('option').evaluateAll((list) => list.filter((o) => !o.disabled).map((o) => o.value));
        await thing.selectOption(pick(values), { timeout: 1000 });
      } else if (info.tag === 'TEXTAREA' || (info.tag === 'INPUT' && !['checkbox', 'radio', 'file', 'submit', 'button'].includes(info.type))) {
        await thing.fill(typed(info.type), { timeout: 1000 });
      } else if (info.type !== 'file') {
        await thing.click({ timeout: 1000, clickCount: random() < 0.15 ? 2 : 1 });
      }
    } catch { steps[steps.length - 1] += ' (covered or gone)'; }
    await page.waitForTimeout(random() < 0.3 ? 600 : 120);

    const look = await page.evaluate(() => ({
      text: document.body.innerText,
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      title: [...document.querySelectorAll('h1,h2,h3')].map((h) => h.innerText).slice(0, 4).join('|')
    })).catch(() => null);
    if (!look) continue;
    const word = look.text.match(BROKEN);
    if (word && broken !== word[0]) say(`broken words: "${look.text.slice(Math.max(0, word.index - 60), word.index + 40).replace(/\n/g, ' / ')}"`);
    broken = word?.[0] ?? '';
    if (look.over > 1 && wide !== look.title) say(`page is ${look.over}px wider than the screen on ${look.title}`);
    wide = look.over > 1 ? look.title : '';
    if (!look.text.trim()) {
      await page.waitForTimeout(3000);
      if (!(await page.evaluate(() => document.body.innerText.trim()))) say('blank screen');
    }
    if (AXE && !seenScreens.has(look.title + root)) {
      seenScreens.add(look.title + root);
      await page.evaluate(AXE);
      const bad = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ['violations'] })).violations
        .filter((v) => ['serious', 'critical'].includes(v.impact)).flatMap((v) => v.nodes.slice(0, 6).map((n) => `${v.id}: ${(n.any[0]?.message || '').slice(0, 130)} ${n.html.slice(0, 220)}`))).catch(() => []);
      bad.forEach((item) => say(`hard to use: ${item}`));
    }
  }
  if (recover && problems.length === 0) {
    expect(recover(), 'calls that met bad internet').toBeGreaterThan(0);
    const spinning = () => page.evaluate(() => [...document.querySelectorAll('button, p, div, span')]
      .filter((el) => el.offsetParent && !el.children.length).map((el) => el.innerText.trim()).join('\n'));
    let stuck = null;
    for (let i = 0; i < 15; i += 1) {
      stuck = (await spinning()).match(SPINNING);
      if (!stuck) break;
      await page.waitForTimeout(1000);
    }
    if (stuck) say(`still spinning after the internet came back: "${stuck[0]}"`);
  }
  expect(problems, `robot seed ${seed}, last steps: ${steps.slice(-12).join(' > ')}`).toEqual([]);
};

for (const [size, viewport] of Object.entries(SIZES)) {
  for (const role of ['owner', 'tutor']) {
    test(`the robot finds nothing broken: ${role} on a ${size}`, async ({ page }) => {
      test.setTimeout(60_000 + STEPS * 1500);
      await page.setViewportSize(viewport);
      const world = await seedWorld();
      const person = role === 'owner' ? await seedPerson({ role: 'owner' }) : world.tutor;
      await page.goto('/');
      await robot(page, { seed: SEED, size: `${role} ${size}`, login: () => enterPin(page, person.pin) });
    });
  }
}

for (const [role, size] of [['owner', 'computer'], ['owner', 'phone'], ['tutor', 'ipad'], ['tutor', 'phone']]) {
  test(`the robot finds nothing broken with bad internet: ${role} on a ${size}`, async ({ page }) => {
    test.setTimeout(90_000 + STEPS * 2500);
    await page.setViewportSize(SIZES[size]);
    const world = await seedWorld();
    const person = role === 'owner' ? await seedPerson({ role: 'owner' }) : world.tutor;
    const recover = await badInternet(page, SEED);
    await page.goto('/');
    await robot(page, { seed: SEED + 50, size: `${role} ${size}, bad internet`, login: () => enterPin(page, person.pin), recover });
  });
}
