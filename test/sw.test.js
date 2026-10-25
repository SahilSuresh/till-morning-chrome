const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT } = require('./load');
const { fakeChrome, clock } = require('./fake-chrome');

const tick = () => new Promise((r) => setImmediate(r));

function startWorker(at, seed = {}) {
  const chrome = fakeChrome();
  Object.assign(chrome._data, structuredClone(seed));
  const time = clock(at);
  const context = vm.createContext({ console, URL, setTimeout, setImmediate, Intl, structuredClone, chrome, Date: time.Date });
  context.globalThis = context;
  context.self = context;
  context.importScripts = (...files) => {
    for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), context, { filename: f });
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/background/sw.js'), 'utf8'), context, { filename: 'sw.js' });
  return { chrome, time, context };
}

const at = (d, h, m = 0) => new Date(2026, 9, d, h, m);
const basket = { price: 86.5, items: 2, host: 'asos.com', url: 'https://www.asos.com/checkout', what: 'asos.com basket, 2 items' };

test('wait answers the card: how long, when, why, and work time', async () => {
  const { chrome } = startWorker(at(25, 21, 10));
  const w = await chrome.send({ type: 'wait', price: 86.5 });
  assert.equal(w.waits, '10 h 50 min');
  assert.equal(w.ready, '08:00 tomorrow');
  assert.deepEqual([...w.why], ['£87: 9 h', 'Ready at night? 08:00']);
  assert.equal(w.work, '7 h 13 min');
  assert.equal(w.night, false);
});

test('night lock is on from 23:00, and can be turned off', async () => {
  let { chrome } = startWorker(at(25, 23, 30));
  let w = await chrome.send({ type: 'wait', price: 30 });
  assert.equal(w.night, true);
  assert.equal(w.nightEnds, '07:00');
  ({ chrome } = startWorker(at(25, 23, 30), { settings: { nightLock: { on: false } } }));
  w = await chrome.send({ type: 'wait', price: 30 });
  assert.equal(w.night, false);
});

test('park puts the basket in the waiting room and sets an alarm for when it is ready', async () => {
  const { chrome } = startWorker(at(25, 21, 10));
  const r = await chrome.send({ type: 'park', ...basket });
  assert.equal(r.ok, true);
  assert.equal(r.ready, '08:00 tomorrow');
  const [entry] = chrome._data.parked;
  assert.equal(entry.status, 'waiting');
  assert.equal(entry.total, 86.5);
  assert.equal(entry.readyAt, at(26, 8).getTime());
  assert.equal(chrome._alarms.get(`park:${entry.id}`).scheduledTime, at(26, 8).getTime());
});

test('remind me in 1 hour sets a one-hour alarm', async () => {
  const { chrome } = startWorker(at(25, 14));
  const r = await chrome.send({ type: 'remind', ...basket });
  assert.equal(r.ready, '15:00 today');
  const [entry] = chrome._data.parked;
  assert.equal(chrome._alarms.get(`remind:${entry.id}`).scheduledTime, at(25, 15).getTime());
});

test('when the alarm goes, a notification brings the basket back', async () => {
  const { chrome, time } = startWorker(at(25, 21, 10));
  await chrome.send({ type: 'park', ...basket });
  const [entry] = chrome._data.parked;
  time.set(at(26, 8));
  chrome.alarms.onAlarm.fire({ name: `park:${entry.id}` });
  await tick(); await tick();
  assert.equal(chrome._data.parked[0].status, 'ready');
  const note = chrome._notes.get(`tm:${entry.id}`);
  assert.equal(note.title, 'Good morning');
  assert.equal(note.message, 'Your asos.com basket (£86.50) waited. Still want it?');
  assert.deepEqual([...note.buttons.map((b) => b.title)], ['Open basket', 'Let it go']);
});

test('Open basket opens the shop; Let it go just records it', async () => {
  const { chrome } = startWorker(at(25, 14));
  await chrome.send({ type: 'park', ...basket });
  await chrome.send({ type: 'park', ...basket, url: 'https://www.asos.com/bag' });
  const [a, b] = chrome._data.parked;
  chrome.notifications.onButtonClicked.fire(`tm:${a.id}`, 0);
  chrome.notifications.onButtonClicked.fire(`tm:${b.id}`, 1);
  await tick(); await tick(); await tick();
  const [a2, b2] = chrome._data.parked;
  assert.equal(a2.status, 'opened');
  assert.equal(b2.status, 'let-go');
  assert.deepEqual([...chrome._tabs.map((t) => t.url)], ['https://www.asos.com/checkout']);
});

test('waiting room buttons work through messages too', async () => {
  const { chrome } = startWorker(at(25, 14));
  const r = await chrome.send({ type: 'park', ...basket });
  assert.deepEqual({ ...(await chrome.send({ type: 'letGo', id: r.id })) }, { ok: true });
  assert.equal(chrome._data.parked[0].status, 'let-go');
});

test('after a restart, missing alarms come back and overdue baskets are ready', async () => {
  const seed = {
    parked: [
      { id: 'old', kind: 'park', host: 'asos.com', total: 40, parkedAt: at(24, 20).getTime(), readyAt: at(25, 8).getTime(), status: 'waiting' },
      { id: 'new', kind: 'park', host: 'zara.com', total: 60, parkedAt: at(25, 12).getTime(), readyAt: at(25, 18).getTime(), status: 'waiting' },
      { id: 'done', kind: 'park', host: 'next.co.uk', total: 10, parkedAt: 1, readyAt: 2, status: 'let-go' },
    ],
  };
  const { chrome } = startWorker(at(25, 14), seed);
  chrome.runtime.onStartup.fire();
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(chrome._alarms.get('park:new').scheduledTime, at(25, 18).getTime());
  assert.equal(chrome._data.parked.find((p) => p.id === 'old').status, 'ready');
  assert.ok(chrome._notes.has('tm:old'));
  assert.ok(!chrome._notes.has('tm:done'));
});

test('unknown messages are left alone', async () => {
  const { chrome } = startWorker(at(25, 14));
  assert.equal(await chrome.send({ type: 'nope' }), undefined);
});
