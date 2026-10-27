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

test('the waiting room ticket counts down, fills a bar and says why it waits', () => {
  const now = new Date(2026, 9, 26, 21, 30).getTime();
  const p = { id: 'w1', kind: 'park', host: 'amazon.co.uk', total: 15.97, items: 1, parkedAt: new Date(2026, 9, 26, 21, 22).getTime(), readyAt: new Date(2026, 9, 27, 8, 0).getTime(), status: 'waiting' };
  const html = ticket.waitCard(p, now);
  assert.match(html, /<b>10 h 30 min<\/b><span>to go<\/span>/);
  assert.match(html, /aria-valuenow="2"/);
  // Baskets from before 0.8.0 have no reason kept, so it's worked out from the price.
  assert.match(html, /<li>£20 or less: 1 h<\/li><li>Would end at night, so 08:00<\/li>/);
  assert.match(html, /<b>08:00<\/b><span>tomorrow<\/span>/);
  assert.match(html, /data-act="letGo" data-id="w1">Let it go now/);
  assert.doesNotMatch(html, /data-act="open"/, 'it only opens once it is ready');
});

test('a ready basket in the waiting room offers Open or Let it go', () => {
  const html = ticket.waitCard({ ...base, why: ['£87: 9 h'], status: 'ready', readyAt: Date.now() - 1 });
  assert.match(html, /class="wt ready"/);
  assert.match(html, /Ready now/);
  assert.match(html, /data-act="open" data-id="1">Open the basket/);
  assert.match(html, /<li>£87: 9 h<\/li>/);
});

test('a reminder and a no-buy basket say why they wait', () => {
  assert.deepEqual([...ticket.whyFor({ kind: 'remind' })], ['You asked for a reminder in 1 hour']);
  assert.deepEqual([...ticket.whyFor({ kind: 'park', reason: 'nobuy' })], ['Saved till your no-buy month ends']);
});

test('your note plays from the waiting room: a strip when ready, a small button while waiting', () => {
  const note = { text: 'Stay strong. You don’t need this tonight.', secs: 6 };
  const ready = ticket.waitCard({ ...base, status: 'ready', readyAt: Date.now() - 1 }, Date.now(), { note });
  assert.match(ready, /class="wt-voice" data-act="voice"/);
  assert.match(ready, /Before you decide, hear your note/);
  assert.match(ready, /“Stay strong\. You don’t need this tonight\.”/);
  const waiting = ticket.waitCard({ ...base, readyAt: Date.now() + 3600e3 }, Date.now(), { note: { text: '', secs: 9 } });
  assert.match(waiting, /class="wt-note" data-act="voice"/);
  assert.doesNotMatch(waiting, /wt-voice/);
  assert.doesNotMatch(ticket.waitCard({ ...base, status: 'ready', readyAt: Date.now() - 1 }), /data-act="voice"/, 'no note, no button');
  assert.doesNotMatch(ticket.waitCard({ ...base, status: 'ready', readyAt: 1 }, Date.now(), { note: { text: '<b>x</b>', secs: 3 } }), /<b>x<\/b>/, 'the words are escaped');
});
