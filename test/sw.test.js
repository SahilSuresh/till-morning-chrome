const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT } = require('./load');
const { fakeChrome, clock, fakeFetch } = require('./fake-chrome');

const tick = () => new Promise((r) => setImmediate(r));
const plain = (x) => JSON.parse(JSON.stringify(x));

function startWorker(at, seed = {}, rdapAnswers = {}) {
  const chrome = fakeChrome();
  Object.assign(chrome._data, structuredClone(seed));
  const time = clock(at);
  const fetch = fakeFetch(ROOT, rdapAnswers);
  const context = vm.createContext({ console, URL, setTimeout, clearTimeout, setImmediate, Intl, structuredClone, crypto, chrome, fetch, AbortController, Date: time.Date });
  context.globalThis = context;
  context.self = context;
  context.importScripts = (...files) => {
    for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), context, { filename: f });
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/background/sw.js'), 'utf8'), context, { filename: 'sw.js' });
  return { chrome, time, context, fetch };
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

// ---- Spending ---------------------------------------------------------------------------------------

const withBudget = (budget) => ({ settings: { budget } });

test('checkout notes the total without counting it, and says when it is over budget', async () => {
  const { chrome } = startWorker(at(25, 14), withBudget({ monthly: 150, payday: 28 }));
  await chrome.send({ type: 'addOrder', host: 'next.co.uk', total: 120, at: at(20, 12).getTime() });
  const r = await chrome.send({ type: 'checkout', price: 35, items: 1, host: 'boohoo.com' });
  assert.deepEqual({ ...r.over }, { kind: 'monthly', by: 5, left: 30 });
  assert.equal(r.meter.month, 'October');
  assert.equal(r.meter.spent, 120);
  assert.equal(r.waits, '4 h');
  assert.equal(chrome._data.seen.length, 1);
  assert.equal(chrome._data.orders.length, 1, 'a checkout is not an order');
});

test('no budget, no over-budget card', async () => {
  const { chrome } = startWorker(at(25, 14));
  const r = await chrome.send({ type: 'checkout', price: 500, host: 'currys.co.uk' });
  assert.equal(r.over, null);
});

test('a thank-you page counts the order once, with pay-later in full', async () => {
  const { chrome } = startWorker(at(24, 21, 14), withBudget({ monthly: 150, payday: 28 }));
  const r = await chrome.send({ type: 'order', host: 'asos.com', total: 86.5, items: 2, payLater: 'Klarna', ref: 'tag1' });
  assert.equal(r.ok, true);
  assert.equal(r.meter.spent, 86.5);
  assert.deepEqual([...r.order.plan.map((i) => i.amount)], [28.84, 28.83, 28.83]);
  assert.deepEqual({ ...r.stillToPay }, { amount: 57.66, plans: 1 });
  const again = await chrome.send({ type: 'order', host: 'asos.com', total: 86.5, items: 2, payLater: 'Klarna', ref: 'tag1' });
  assert.equal(again.reason, 'already-counted');
  assert.equal(chrome._data.orders.length, 1);
});

test('two thank-you messages at once still count one order', async () => {
  const { chrome } = startWorker(at(24, 21));
  const msg = { type: 'order', host: 'zara.com', total: 49.99 };
  const [a, b] = await Promise.all([chrome.send(msg), chrome.send(msg)]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  assert.equal(chrome._data.orders.length, 1);
});

test('a thank-you page with no total uses the total read at checkout', async () => {
  const { chrome, time } = startWorker(at(25, 14));
  await chrome.send({ type: 'checkout', price: 24.8, host: 'deliveroo.co.uk', payLater: null });
  time.set(at(25, 14, 20));
  const r = await chrome.send({ type: 'order', host: 'deliveroo.co.uk', total: null });
  assert.equal(r.ok, true);
  assert.equal(r.order.total, 24.8);
  const none = await chrome.send({ type: 'order', host: 'argos.co.uk', total: null });
  assert.equal(none.reason, 'no-total');
});

test('"Sent it back" and "Not an order" take an order off the limit; undo puts it back', async () => {
  const { chrome } = startWorker(at(25, 14));
  const { order } = await chrome.send({ type: 'order', host: 'zara.com', total: 49.99 });
  await chrome.send({ type: 'fixOrder', id: order.id, status: 'returned' });
  assert.equal((await chrome.send({ type: 'meter' })).spent, 0);
  assert.ok(chrome._data.orders[0].returnedAt);
  await chrome.send({ type: 'fixOrder', id: order.id, status: 'counted' });
  assert.equal((await chrome.send({ type: 'meter' })).spent, 49.99);
  assert.equal((await chrome.send({ type: 'fixOrder', id: order.id, status: 'deleted' })).ok, false);
});

test('"Add an order" checks what it is given', async () => {
  const { chrome } = startWorker(at(25, 14));
  assert.equal((await chrome.send({ type: 'addOrder', host: 'boots.com', total: '20.70', payLater: 'Laybuy' })).order.plan.length, 6);
  assert.equal((await chrome.send({ type: 'addOrder', host: '', total: 5 })).ok, false);
  assert.equal((await chrome.send({ type: 'addOrder', host: 'x', total: -5 })).ok, false);
  assert.equal((await chrome.send({ type: 'addOrder', host: 'x', total: 5, payLater: 'Bogus' })).order.payLater, null);
});

test('over-budget moments are kept for the report', async () => {
  const { chrome } = startWorker(at(25, 14));
  await chrome.send({ type: 'moment', host: 'boohoo.com', total: 35, by: 5, outcome: 'parked' });
  assert.equal(chrome._data.moments[0].outcome, 'parked');
});

// ---- The shop check ---------------------------------------------------------------------------------

const fakeShop = (host = 'nike-outlet-uk.shop', timer = null) => ({
  url: `https://${host}/checkout`,
  host,
  capturedAt: at(25, 14).toISOString(),
  pages: [
    { kind: 'home', url: `https://${host}/`, title: 'Nike Outlet UK', timer,
      text: 'Nike Outlet UK\nNike Air Max 90\nWas £120.00 Now £33.00\nNike Dunk Low\nWas £110.00 Now £29.00\nNike trainers 72% off\nContact: nikeoutletuk@gmail.com',
      links: [{ href: '#', abs: `https://${host}/#`, text: 'Facebook' }], images: [] },
    { kind: 'checkout', url: `https://${host}/checkout`, title: 'Checkout', text: 'Checkout\nTotal £33.00\nPay now', links: [], images: [] },
  ],
});
const registered = (days) => ({
  events: [{ eventAction: 'registration', eventDate: new Date(at(25, 14).getTime() - days * 86400000).toISOString() }],
  entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['version', {}, 'text', '4.0'], ['fn', {}, 'text', 'Example Registrar Ltd']]] }],
});

test('a fake shop gets High risk, with plain reasons', async () => {
  const { chrome } = startWorker(at(25, 14), {}, { 'nike-outlet-uk.shop': registered(9) });
  const r = await chrome.send({ type: 'scan', snapshot: fakeShop() });
  assert.equal(r.level, 'high');
  assert.ok(r.reasons.includes('Website registered 9 days ago'), r.reasons.join(' | '));
  assert.ok(r.reasons.some((x) => /Nike/.test(x)));
  assert.equal(r.all.length, r.count);
  assert.equal(r.all[0], r.reasons[0]);
  assert.equal(r.lookupFailed, false);
});

test('the only outside requests are the registry list and the bare domain', async () => {
  const { chrome, fetch } = startWorker(at(25, 14), {}, { 'nike-outlet-uk.shop': registered(9) });
  await chrome.send({ type: 'scan', snapshot: fakeShop() });
  await chrome.send({ type: 'scan', snapshot: fakeShop() });
  const outside = fetch.calls.filter((u) => !u.startsWith('chrome-extension:'));
  assert.deepEqual(outside, ['https://data.iana.org/rdap/dns.json', 'https://rdap.centralnic.com/shop/domain/nike-outlet-uk.shop']);
  assert.ok(!outside.some((u) => /checkout|gmail|Nike Air/i.test(u)));
});

test('the 100,000 most-visited sites are not looked up', async () => {
  const { chrome, fetch } = startWorker(at(25, 14));
  const r = await chrome.send({ type: 'scan', snapshot: fakeShop('www.google.com') });
  assert.equal(r.ok, true);
  assert.equal(fetch.calls.filter((u) => !u.startsWith('chrome-extension:')).length, 0);
});

test('no registry answer: the check still runs, and says so', async () => {
  const { chrome } = startWorker(at(25, 14));
  const r = await chrome.send({ type: 'scan', snapshot: fakeShop() });
  assert.equal(r.lookupFailed, true);
  assert.ok(['high', 'look'].includes(r.level));
});

test('a countdown that starts again on the next visit counts as fake urgency', async () => {
  const { chrome, time } = startWorker(at(25, 14), {}, { 'nike-outlet-uk.shop': registered(400) });
  const first = await chrome.send({ type: 'scan', snapshot: fakeShop(undefined, 600) });
  assert.ok(!first.signals.includes('timer_reset'));
  time.set(new Date(at(25, 14).getTime() + 60000));
  const again = await chrome.send({ type: 'scan', snapshot: fakeShop(undefined, 600) });
  assert.ok(again.signals.includes('timer_reset'), again.signals.join(' '));
  time.set(new Date(at(25, 14).getTime() + 120000));
  const real = await chrome.send({ type: 'scan', snapshot: fakeShop(undefined, 480) });
  assert.ok(!real.signals.includes('timer_reset'), 'a real countdown keeps going down');
});

test('a bot-check page gets "couldn\'t read", not a verdict, and nothing is looked up', async () => {
  const { chrome, fetch } = startWorker(at(25, 14));
  const challenge = (title, text) => ({ url: 'https://shop.example.com/', host: 'shop.example.com', pages: [{ kind: 'home', url: 'https://shop.example.com/', title, text, links: [], images: [] }] });
  for (const snap of [
    challenge('Just a moment...', 'shop.example.com\nVerifying you are human. This may take a few seconds.\nshop.example.com needs to review the security of your connection before proceeding.'),
    challenge('shop.example.com', 'Verify you are human by completing the action below.'),
    challenge('Shop', ''),
  ]) {
    const r = await chrome.send({ type: 'scan', snapshot: snap });
    assert.equal(r.level, 'unreadable', snap.pages[0].title);
  }
  assert.equal(fetch.calls.filter((u) => !u.startsWith('chrome-extension:')).length, 0);
  // A short but real page is still checked.
  assert.notEqual((await chrome.send({ type: 'scan', snapshot: fakeShop() })).level, 'unreadable');
});

test('"I trust this shop" stops the warnings for it', async () => {
  const { chrome, fetch } = startWorker(at(25, 14));
  await chrome.send({ type: 'trust', domain: 'nike-outlet-uk.shop' });
  const r = await chrome.send({ type: 'scan', snapshot: fakeShop() });
  assert.equal(r.level, 'trusted');
  assert.equal(fetch.calls.filter((u) => !u.startsWith('chrome-extension:')).length, 0);
});

test('"Leave this shop" closes the tab it came from', async () => {
  const { chrome } = startWorker(at(25, 14));
  await chrome.send({ type: 'leave' }, { tab: { id: 42 } });
  assert.deepEqual([...chrome._closed], [42]);
});

test('checking every shop registers the card everywhere once allowed, and removes it when not', async () => {
  const { chrome } = startWorker(at(25, 14));
  assert.equal((await chrome.send({ type: 'allSites' })).on, false);
  assert.equal(chrome._scripts.size, 0);
  chrome._allSites = true;
  await chrome.send({ type: 'allSites' });
  const reg = chrome._scripts.get('all-sites');
  assert.deepEqual([...reg.matches], ['*://*/*']);
  assert.ok(reg.excludeMatches.includes('*://*.asos.com/*'));
  assert.ok(reg.js.includes('src/content/snapshot.js'));
  chrome._allSites = false;
  await chrome.send({ type: 'allSites' });
  assert.equal(chrome._scripts.size, 0);
});

test('registry answers: date and registrar', () => {
  const { context } = startWorker(at(25, 14));
  const r = context.TM.rdap.parse(registered(9), 'rdap.centralnic.com');
  assert.equal(r.registrar, 'Example Registrar Ltd');
  assert.ok(r.registered);
});

// ---- The free week -------------------------------------------------------------------------------
const DAY = 24 * 3600 * 1000;

test('installing starts the free week, sets its reminders and opens the welcome page', async () => {
  const { chrome } = startWorker(at(25, 20));
  chrome.runtime.onInstalled.fire({ reason: 'install' });
  await tick(); await tick(); await tick();
  const rec = chrome._data.plan;
  assert.equal(rec.trialStart, at(25, 20).getTime());
  assert.match(rec.userId, /^[0-9a-f-]{36}$/);
  assert.equal(chrome._alarms.get('plan:trial-remind').scheduledTime, at(30, 20).getTime());
  assert.equal(chrome._alarms.get('plan:trial-end').scheduledTime, at(25, 20).getTime() + 7 * DAY);
  assert.deepEqual(chrome._tabs.map((t) => t.url), ['chrome-extension://test/src/pages/welcome.html']);
  // An update keeps the free week where it was and opens nothing.
  const before = rec.trialStart;
  chrome.runtime.onInstalled.fire({ reason: 'update' });
  await tick(); await tick();
  assert.equal(chrome._data.plan.trialStart, before);
  assert.equal(chrome._tabs.length, 1);
});

test('during the free week everything works; after it the pause and order counting stop, and nothing is deleted', async () => {
  const start = at(18, 9).getTime();
  const seed = { plan: { trialStart: start, userId: 'u1', paid: null }, orders: [{ id: 'o1', host: 'asos.com', total: 20, at: at(20, 12).getTime(), status: 'counted', source: 'page' }] };
  let { chrome } = startWorker(at(24, 21), seed);
  assert.equal((await chrome.send({ type: 'checkout', ...basket })).locked, undefined);
  assert.equal((await chrome.send({ type: 'plan' })).day, 7);

  ({ chrome } = startWorker(at(25, 21), seed));
  const p = await chrome.send({ type: 'plan' });
  assert.equal(p.kind, 'ended');
  assert.equal(p.payments, false);
  assert.deepEqual(plain(await chrome.send({ type: 'checkout', ...basket })), { locked: true });
  assert.equal(chrome._data.seen, undefined, 'nothing logged at checkout');
  assert.equal((await chrome.send({ type: 'park', ...basket })).ok, false);
  assert.equal((await chrome.send({ type: 'remind', ...basket })).ok, false);
  assert.deepEqual(plain(await chrome.send({ type: 'order', host: 'asos.com', total: 40 })), { ok: false, reason: 'locked' });
  assert.equal(chrome._data.orders.length, 1, 'the log is kept');
  // The shop check is free: it still answers.
  assert.equal((await chrome.send({ type: 'trust', domain: 'example.co.uk' })).ok, true);
});

test('a paid plan unlocks after the free week', async () => {
  const seed = { plan: { trialStart: at(1, 9).getTime(), userId: 'u1', paid: { active: true, period: 'monthly', renewsAt: at(30, 9).getTime() } } };
  const { chrome } = startWorker(at(25, 21), seed);
  assert.equal((await chrome.send({ type: 'checkout', ...basket })).locked, undefined);
  assert.equal((await chrome.send({ type: 'plan' })).kind, 'paid');
});

test('reminder notifications say no card was taken, and only fire when still true', async () => {
  const seed = { plan: { trialStart: at(20, 9).getTime(), userId: 'u1', paid: null } };
  let { chrome, time } = startWorker(at(25, 9), seed);
  chrome.alarms.onAlarm.fire({ name: 'plan:trial-remind' });
  await tick(); await tick();
  const note = chrome._notes.get('plan:trial-remind');
  assert.equal(note.title, 'Your free week ends in 2 days');
  assert.match(note.message, /No card was taken, so nothing will be charged/);
  // Bought a plan before the end: no "has ended" notice.
  chrome._data.plan.paid = { active: true, period: 'monthly' };
  time.set(at(27, 9));
  chrome.alarms.onAlarm.fire({ name: 'plan:trial-end' });
  await tick(); await tick();
  assert.equal(chrome._notes.has('plan:trial-end'), false);
  // Clicking a plan notice opens the plan page.
  chrome.notifications.onClicked.fire('plan:trial-remind');
  await tick();
  assert.equal(chrome._tabs.at(-1).url, 'chrome-extension://test/src/pages/plan.html');
});

test('a yearly plan gets a reminder 7 days before it renews', async () => {
  const seed = { plan: { trialStart: at(1, 9).getTime(), userId: 'u1', paid: { active: true, period: 'yearly', renewsAt: new Date(2027, 9, 28, 9).getTime() } } };
  const { chrome } = startWorker(at(25, 21), seed);
  chrome.runtime.onStartup.fire();
  await tick(); await tick(); await tick();
  assert.equal(chrome._alarms.get('plan:renew').scheduledTime, new Date(2027, 9, 21, 9).getTime());
  chrome.alarms.onAlarm.fire({ name: 'plan:renew' });
  await tick(); await tick();
  const note = chrome._notes.get('plan:renew');
  assert.equal(note.title, 'Your yearly plan renews in 7 days');
  assert.match(note.message, /^£24\.99 on Thu 28 Oct\. To cancel, open the plan page: it's one click\.$/);
});

test('until payments are set up, nobody can buy', async () => {
  const { chrome } = startWorker(at(25, 21));
  assert.deepEqual(plain(await chrome.send({ type: 'buy', period: 'yearly' })), { ok: false, reason: 'not-open' });
  assert.deepEqual(plain(await chrome.send({ type: 'manage' })), { ok: false, reason: 'not-open' });
  assert.equal(chrome._tabs.length, 0);
});

test('"Delete everything" clears the log, baskets and settings, keeps the plan record', async () => {
  const seed = {
    plan: { trialStart: at(20, 9).getTime(), userId: 'u1', paid: null },
    orders: [{ id: 'o1' }], parked: [{ id: 'p1', kind: 'park', status: 'waiting', readyAt: at(26, 8).getTime() }],
    settings: { wage: 20 }, rdapCache: { 'x.com': {} },
  };
  const { chrome } = startWorker(at(25, 21), seed);
  await chrome.alarms.create('park:p1', { when: at(26, 8).getTime() });
  await chrome.alarms.create('plan:trial-end', { when: at(27, 9).getTime() });
  assert.equal((await chrome.send({ type: 'deleteData' })).ok, true);
  assert.deepEqual(Object.keys(chrome._data), ['plan']);
  assert.deepEqual([...chrome._alarms.keys()], ['plan:trial-end']);
});
