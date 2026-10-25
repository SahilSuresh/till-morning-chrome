const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { plan } = load(['src/shared/plan.js']).TM;
const DAY = 24 * 3600 * 1000;
const start = new Date(2026, 9, 25, 20, 0).getTime();
const plain = (x) => JSON.parse(JSON.stringify(x));

test('the free week: day 1 to day 7, then it ends', () => {
  const rec = { trialStart: start };
  assert.deepEqual(plain(plan.status(rec, start)), { kind: 'trial', unlocked: true, day: 1, of: 7, endsAt: start + 7 * DAY });
  assert.equal(plan.status(rec, start + 2.5 * DAY).day, 3);
  assert.equal(plan.status(rec, start + 7 * DAY - 1).day, 7);
  const ended = plan.status(rec, start + 7 * DAY);
  assert.equal(ended.kind, 'ended');
  assert.equal(ended.unlocked, false);
  assert.equal(ended.hadPlan, false);
});

test('no plan record yet: nobody is locked out', () => {
  assert.equal(plan.status({}, start).unlocked, true);
  assert.equal(plan.status(undefined, start).kind, 'trial');
});

test('a paid plan unlocks; a lapsed one locks, and remembers there was one', () => {
  const paid = { trialStart: start - 30 * DAY, paid: { active: true, period: 'yearly', renewsAt: start + 300 * DAY } };
  assert.equal(plan.status(paid, start).kind, 'paid');
  assert.equal(plan.status(paid, start).unlocked, true);
  const lapsed = { ...paid, paid: { ...paid.paid, active: false } };
  assert.equal(plan.status(lapsed, start).kind, 'ended');
  assert.equal(plan.status(lapsed, start).hadPlan, true);
});

test('reminders: 2 days before the free week ends, at the end, and 7 days before a yearly renewal', () => {
  assert.deepEqual(plain(plan.reminders({ trialStart: start }, start)), [
    { name: 'plan:trial-remind', when: start + 5 * DAY },
    { name: 'plan:trial-end', when: start + 7 * DAY },
  ]);
  // Past ones are dropped.
  assert.deepEqual(plain(plan.reminders({ trialStart: start }, start + 6 * DAY)).map((r) => r.name), ['plan:trial-end']);
  const yearly = { trialStart: start, paid: { active: true, period: 'yearly', renewsAt: start + 365 * DAY } };
  assert.deepEqual(plain(plan.reminders(yearly, start)), [{ name: 'plan:renew', when: start + 358 * DAY }]);
  // Monthly, or already cancelled: no renewal reminder.
  assert.deepEqual(plain(plan.reminders({ ...yearly, paid: { ...yearly.paid, period: 'monthly' } }, start)), []);
  assert.deepEqual(plain(plan.reminders({ ...yearly, paid: { ...yearly.paid, cancelsAt: start + 365 * DAY } }, start)), []);
});

test('prices: £3.99 a month or £24.99 a year, about £2.08 a month', () => {
  assert.deepEqual(plain(plan.PRICES), { monthly: 3.99, yearly: 24.99 });
  assert.equal(plan.perMonth(24.99), 2.08);
});
