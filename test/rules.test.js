const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { rules } = load(['src/shared/rules.js']).TM;
const at = (d, h, m = 0) => new Date(2026, 9, d, h, m); // 25 Oct 2026 is a Sunday
const hm = (d) => `${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

test('£86.50 at 21:10 waits 9 h, lands at night, so moves to 07:00 when the night ends', () => {
  const w = rules.wait({ price: 86.5, now: at(25, 21, 10) });
  assert.equal(hm(w.ready), '26 07:00');
  assert.deepEqual([...w.why], ['£87: 9 h', 'Would end at night, so 07:00']);
});

test('the wait ends when your own night ends', () => {
  const w = rules.wait({ price: 86.5, now: at(25, 19, 10), night: { from: 22, to: 6 } }); // 04:10
  assert.equal(hm(w.ready), '26 06:00');
  assert.deepEqual([...w.why], ['£87: 9 h', 'Would end at night, so 06:00']);
  const late = rules.wait({ price: 86.5, now: at(25, 21, 10), night: { from: 0, to: 9 } }); // 06:10
  assert.equal(hm(late.ready), '26 09:00');
  assert.equal(hm(rules.wait({ band: 'unsure', now: at(25, 10), night: { from: 23, to: 8 } }).ready), '26 08:00');
});

test('£15.97 at 21:20 is ready at 22:20, before the night starts', () => {
  const w = rules.wait({ price: 15.97, now: at(25, 21, 20) });
  assert.equal(hm(w.ready), '25 22:20');
  assert.deepEqual([...w.why], ['£20 or less: 1 h']);
});

test('£20 or less waits 1 hour', () => {
  const w = rules.wait({ price: 15, now: at(25, 12) });
  assert.equal(hm(w.ready), '25 13:00');
  assert.deepEqual([...w.why], ['£20 or less: 1 h']);
  assert.equal(hm(rules.wait({ price: 20, now: at(25, 12) }).ready), '25 13:00');
});

test('£20 at 22:30 would be ready 23:30, so it waits till 07:00', () => {
  const w = rules.wait({ price: 20, now: at(25, 22, 30) });
  assert.equal(hm(w.ready), '26 07:00');
  assert.equal(hm(rules.wait({ price: 15.97, now: at(26, 2, 11) }).ready), '26 07:00', 'at 02:11 it comes back at 07:00, not 08:00');
});

test('sale week doubles the wait', () => {
  const w = rules.wait({ price: 120, sale: true, now: at(25, 9) });
  assert.equal(hm(w.ready), '26 09:00');
  assert.deepEqual([...w.why], ['£120: 12 h', 'Sale week: ×2']);
});

test('not sure waits till the night ends, 07:00', () => {
  assert.equal(hm(rules.wait({ band: 'unsure', now: at(25, 10) }).ready), '26 07:00');
  assert.equal(hm(rules.wait({ band: 'unsure', now: at(25, 6) }).ready), '25 07:00');
  assert.deepEqual([...rules.wait({ band: 'unsure', now: at(25, 6) }).why], ['Not sure? It waits till 07:00']);
});

test('price bands match the app', () => {
  assert.deepEqual([...rules.wait({ band: '50to100', now: at(25, 9) }).why], ['£50 to £100: 8 h']);
});

test('durations read like people talk', () => {
  assert.equal(rules.duration(9 * 3600e3), '9 h');
  assert.equal(rules.duration(90 * 60e3), '1 h 30 min');
  assert.equal(rules.duration(20e3), '1 min');
  assert.equal(rules.duration(45 * 60e3), '45 min');
});

test('ready labels say today, tomorrow or the weekday', () => {
  const now = at(25, 12);
  assert.equal(rules.readyLabel(at(25, 13), now), '13:00 today');
  assert.equal(rules.readyLabel(at(26, 8), now), '08:00 tomorrow');
  assert.equal(rules.readyLabel(at(27, 8), now), '08:00 Tuesday');
});

test('work time uses the hourly pay, with £12 when pay is missing', () => {
  assert.equal(rules.workTime(86.5, 12), '7 h 13 min');
  assert.equal(rules.workTime(24, 0), '2 h');
});

test('money shows pence only when there are some', () => {
  assert.equal(rules.money(5), '£5');
  assert.equal(rules.money(86.5), '£86.50');
});

test('night lock is 23:00 to 07:00 by default', () => {
  assert.equal(rules.isNight(at(25, 23, 30)), true);
  assert.equal(rules.isNight(at(25, 6, 59)), true);
  assert.equal(rules.isNight(at(25, 7)), false);
  assert.equal(rules.isNight(at(25, 22, 59)), false);
  assert.equal(rules.isNight(at(25, 21), 21, 23), true);
  assert.equal(rules.isNight(at(25, 23), 21, 23), false);
});

test('item counts read properly', () => {
  assert.equal(rules.items(1), '1 item');
  assert.equal(rules.items(3), '3 items');
});
