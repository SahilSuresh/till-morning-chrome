const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { ticket } = load(['src/shared/rules.js', 'src/shared/ticket.js']).TM;
const base = { id: '1', kind: 'park', host: 'asos.com', total: 86.5, items: 2, parkedAt: new Date(2026, 9, 25, 21, 10).getTime(), status: 'waiting' };

test('a waiting ticket shows when it is ready, with a real line break', () => {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);
  const html = ticket.ticket({ ...base, readyAt: tomorrow.getTime() });
  assert.match(html, /asos\.com · £86\.50/);
  assert.match(html, /08:00<br>tomorrow/);
  assert.match(html, /parked 21:10 · 2 items/);
});

test('a ready ticket offers Open and Let it go', () => {
  const html = ticket.ticket({ ...base, status: 'ready', readyAt: Date.now() - 1 });
  assert.match(html, /data-act="open" data-id="1"/);
  assert.match(html, /data-act="letGo" data-id="1"/);
});

test('page text is escaped', () => {
  const html = ticket.ticket({ ...base, host: '<img src=x onerror=alert(1)>', status: 'let-go' });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /Slept<br>on it/);
});

test('waiting first, soonest on top, then decided, newest first', () => {
  const list = [
    { id: 'a', status: 'opened', decidedAt: 1 },
    { id: 'b', status: 'waiting', readyAt: 300 },
    { id: 'c', status: 'ready', readyAt: 100 },
    { id: 'd', status: 'let-go', decidedAt: 5 },
  ];
  assert.deepEqual([...ticket.sortTickets(list).map((p) => p.id)], ['c', 'b', 'd', 'a']);
});
