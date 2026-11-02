const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT } = require('./load');
const { fakeChrome, clock, fakeFetch } = require('./fake-chrome');

const tick = () => new Promise((r) => setImmediate(r));
const plain = (x) => JSON.parse(JSON.stringify(x));

function startWorker(at, seed = {}, rdapAnswers = {}, { payments = null, revenuecat = {} } = {}) {
  const chrome = fakeChrome();
  Object.assign(chrome._data, structuredClone(seed));
  const time = clock(at);
  const fetch = fakeFetch(ROOT, rdapAnswers, revenuecat);
  const context = vm.createContext({ console, URL, setTimeout, clearTimeout, setImmediate, Intl, structuredClone, crypto, chrome, fetch, AbortController, Date: time.Date });
  context.globalThis = context;
  context.self = context;
  context.importScripts = (...files) => {
    for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), context, { filename: f });
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/background/sw.js'), 'utf8'), context, { filename: 'sw.js' });
  // config.js holds the public payment settings; a test can switch payments on after it loads.
  context.TM.config.payments = payments; // tests choose; the shipped config may be on
  return { chrome, time, context, fetch };
}

const at = (d, h, m = 0) => new Date(2026, 9, d, h, m);
const basket = { price: 86.5, items: 2, host: 'asos.com', url: 'https://www.asos.com/checkout', what: 'asos.com basket, 2 items' };

test('wait answers the card: how long, when, why, and work time', async () => {
  const { chrome } = startWorker(at(25, 21, 10));
  const w = await chrome.send({ type: 'wait', price: 86.5 });
  assert.equal(w.waits, '9 h 50 min');
  assert.equal(w.ready, '07:00 tomorrow');
  assert.deepEqual([...w.why], ['£87: 9 h', 'Would end at night, so 07:00']);
  assert.equal(w.nightEnds, '07:00');
  assert.equal(w.nightFrom, '23:00');
  assert.equal(w.work, '7 h 13 min');
  assert.equal(w.workHours, 7.21);
  assert.equal(w.wage, 12);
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

test('the wait follows the night hours you set on Home', async () => {
  const { chrome } = startWorker(at(25, 19, 10), { settings: { nightLock: { on: true, from: 22, to: 6 } } });
  const w = await chrome.send({ type: 'wait', price: 86.5 }); // 9 h from 19:10 is 04:10, in your night
  assert.equal(w.ready, '06:00 tomorrow');
  assert.deepEqual([...w.why], ['£87: 9 h', 'Would end at night, so 06:00']);
  assert.equal(w.nightFrom, '22:00');
  assert.equal(w.nightEnds, '06:00');
  const r = await chrome.send({ type: 'park', ...basket });
  assert.equal(chrome._data.parked[0].readyAt, at(26, 6).getTime());
  assert.equal(r.ready, '06:00 tomorrow');
});

test('park puts the basket in the waiting room and sets an alarm for when it is ready', async () => {
  const { chrome } = startWorker(at(25, 21, 10));
  const r = await chrome.send({ type: 'park', ...basket });
  assert.equal(r.ok, true);
  assert.equal(r.ready, '07:00 tomorrow');
  const [entry] = chrome._data.parked;
  assert.equal(entry.status, 'waiting');
  assert.equal(entry.total, 86.5);
  assert.equal(entry.readyAt, at(26, 7).getTime());
  assert.equal(chrome._alarms.get(`park:${entry.id}`).scheduledTime, at(26, 7).getTime());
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

test('a basket let go before it was ready stays let go, with no notification later', async () => {
  const { chrome, context } = startWorker(at(25, 22, 20));
  const r = await chrome.send({ type: 'park', price: 15.97, items: 1, host: 'amazon.co.uk', url: 'https://www.amazon.co.uk/checkout' });
  const p = chrome._data.parked[0];
  assert.deepEqual([...p.why], ['£20 or less: 1 h', 'Would end at night, so 07:00'], 'the reason is kept with the basket');
  assert.ok(chrome._alarms.has(`park:${r.id}`));
  await chrome.send({ type: 'letGo', id: r.id });
  assert.equal(chrome._alarms.has(`park:${r.id}`), false, 'the alarm is cleared');
  await context.ready(r.id); // an alarm that fired anyway
  assert.equal(chrome._data.parked[0].status, 'let-go');
  assert.equal(chrome._notes.size, 0);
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

test('checkout answers with facts from your own log: this shop, parked baskets here, per day', async () => {
  const seed = {
    settings: { budget: { monthly: 300, perOrder: null, payday: 28 } },
    orders: [{ id: 'o1', host: 'amazon.co.uk', total: 40, at: at(21, 12).getTime(), status: 'counted', source: 'page' }],
    parked: [
      { id: 'p1', kind: 'park', host: 'www.amazon.co.uk', total: 20, parkedAt: at(10, 22).getTime(), readyAt: at(11, 7).getTime(), status: 'let-go' },
      { id: 'p2', kind: 'park', host: 'amazon.co.uk', total: 30, parkedAt: at(12, 22).getTime(), readyAt: at(13, 7).getTime(), status: 'let-go' },
    ],
  };
  const { chrome } = startWorker(at(25, 14), seed);
  const r = await chrome.send({ type: 'checkout', price: 15.97, items: 1, host: 'www.amazon.co.uk' });
  const f = plain(r.facts);
  assert.deepEqual(f.map((x) => x.key), ['slept', 'shop', 'budget']);
  assert.equal(f[0].text, 'You let go both baskets you parked here');
  assert.equal(f[1].text, 'Your 2nd order here in October');
  assert.equal(f[2].text, 'After this: £244.03 for 3 days');
  assert.equal(f[2].sub, 'about £81.34 a day till Wed 28 Oct');
  const over = await chrome.send({ type: 'checkout', price: 400, host: 'amazon.co.uk' });
  assert.equal(plain(over.facts).some((x) => x.key === 'budget'), false);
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
  // "I paid in full": the plan goes, the order still counts.
  assert.equal((await chrome.send({ type: 'fixOrder', id: r.order.id, full: true })).ok, true);
  assert.equal(chrome._data.orders[0].plan, null);
  assert.equal((await chrome.send({ type: 'meter' })).spent, 86.5);
});

test("Klarna offered at checkout doesn't make the order pay-later", async () => {
  const { chrome, time } = startWorker(at(25, 14));
  // An old version kept what the checkout offered; it no longer carries over to the order.
  chrome._data.seen = [{ host: 'jdsports.co.uk', total: 27, items: 2, payLater: 'Klarna', at: at(25, 14).getTime() }];
  time.set(at(25, 14, 20));
  const r = await chrome.send({ type: 'order', host: 'jdsports.co.uk', total: null });
  assert.equal(r.order.total, 27);
  assert.equal(r.order.payLater, null);
  assert.equal(r.order.plan, null);
  assert.equal((await chrome.send({ type: 'order', host: 'x.co.uk', total: 5, payLater: 'Bogus' })).order.payLater, null);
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
  await chrome.send({ type: 'checkout', price: 24.8, host: 'deliveroo.co.uk' });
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

test('a card closed and opened again from its sign changes its answer, not the count', async () => {
  const { chrome } = startWorker(at(25, 14));
  await chrome.send({ type: 'moment', id: 'card-1', host: 'boohoo.com', total: 35, by: 5, outcome: 'back' });
  await chrome.send({ type: 'moment', id: 'card-1', host: 'boohoo.com', total: 35, by: 5, outcome: 'parked' });
  await chrome.send({ type: 'moment', id: 'card-2', host: 'next.co.uk', total: 60, by: 9, outcome: 'sure' });
  assert.deepEqual(chrome._data.moments.map((m) => [m.id, m.outcome]), [['card-1', 'parked'], ['card-2', 'sure']]);
});

test('the note from calm you: the card gets what it says first, and the sound only when asked', async () => {
  const { chrome } = startWorker(at(25, 14));
  assert.equal((await chrome.send({ type: 'note' })).note, null);
  chrome._data.note = { data: 'AAAA', mime: 'audio/webm', secs: 6, text: 'Future you is the one who pays for this.', at: 1 };
  assert.deepEqual(plain((await chrome.send({ type: 'note' })).note), { secs: 6, text: 'Future you is the one who pays for this.' });
  assert.equal((await chrome.send({ type: 'note', full: true })).note.data, 'AAAA');
});

// ---- No-buy month -----------------------------------------------------------------------------------

test('no-buy month: start it for next month, and a paused shop gets the no-buy answer at checkout', async () => {
  const { chrome, time } = startWorker(at(26, 10), withBudget({ monthly: 150, payday: 1 }));
  assert.equal((await chrome.send({ type: 'noBuy', action: 'start', start: 'next', types: [] })).reason, 'no-types');
  const r = await chrome.send({ type: 'noBuy', action: 'start', start: 'next', types: ['Fashion', 'Takeaway', 'Bogus'] });
  assert.equal(r.ok, true);
  assert.equal(r.noBuy.state, 'soon');
  assert.equal(r.noBuy.name, 'No-buy November');
  assert.deepEqual([...chrome._data.settings.noBuy.types], ['Fashion', 'Takeaway']);
  assert.equal((await chrome.send({ type: 'checkout', price: 39.99, host: 'zara.com' })).noBuy, null, 'not started yet');

  time.set(new Date(2026, 10, 9, 21));
  const c = await chrome.send({ type: 'checkout', price: 39.99, host: 'zara.com' });
  assert.equal(c.noBuy.type, 'Fashion');
  assert.equal(c.noBuy.day, 9);
  assert.equal(c.noBuy.until, '1 December');
  assert.equal(c.noBuy.later, 'December');
  assert.equal(c.noBuy.setOn, 'Mon 26 Oct');
  assert.equal((await chrome.send({ type: 'checkout', price: 12, host: 'boots.com' })).noBuy, null, 'chemist not paused');
});

test('"Save it for later" waits in the waiting room until the night ends (07:00) the day the month is over', async () => {
  const { chrome } = startWorker(new Date(2026, 10, 9, 21));
  await chrome.send({ type: 'noBuy', action: 'start', start: 'today', types: ['Fashion'] });
  const r = await chrome.send({ type: 'saveForLater', price: 39.99, host: 'zara.com', url: 'https://www.zara.com/uk/en/shop/checkout' });
  assert.equal(r.ok, true);
  assert.equal(r.ready, 'Wed 9 Dec');
  const [p] = chrome._data.parked;
  assert.equal(p.reason, 'nobuy');
  assert.equal(new Date(p.readyAt).toString(), new Date(2026, 11, 9, 7).toString());
  assert.equal(chrome._alarms.get(`park:${p.id}`).scheduledTime, p.readyAt);
  await chrome.send({ type: 'moment', kind: 'nobuy', host: 'zara.com', total: 39.99, outcome: 'saved' });
  assert.equal(chrome._data.moments[0].kind, 'nobuy');
  await chrome.send({ type: 'noBuy', action: 'end' });
  assert.equal(chrome._data.settings.noBuy, null);
  assert.equal((await chrome.send({ type: 'saveForLater', price: 5, host: 'zara.com' })).reason, 'no-nobuy');
});

test('when a saved basket comes back, the notification says the no-buy month is over', async () => {
  const { chrome, time } = startWorker(new Date(2026, 10, 9, 21));
  await chrome.send({ type: 'noBuy', action: 'start', start: 'today', types: ['Fashion'] });
  await chrome.send({ type: 'saveForLater', price: 39.99, host: 'zara.com', url: 'https://www.zara.com/' });
  const [p] = chrome._data.parked;
  time.set(new Date(p.readyAt));
  chrome.alarms.onAlarm.fire({ name: `park:${p.id}` });
  await tick(); await tick(); await tick();
  const note = chrome._notes.get(`tm:${p.id}`);
  assert.equal(note.title, 'Your no-buy month is over');
  assert.match(note.message, /zara\.com basket \(£39\.99\) waited/);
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

// ---- Payments (RevenueCat) ------------------------------------------------------------------------

const RC = {
  apiKey: 'rcb_test_public',
  entitlement: 'pro',
  links: { monthly: 'https://pay.rev.cat/monthlytoken', yearly: 'https://pay.rev.cat/yearlytoken/' },
  founding: { link: 'https://pay.rev.cat/foundingtoken', price: 14.99, then: 24.99, until: '2026-12-31' },
};
const rcCustomer = ({ product = 'tm_yearly', expires, cancelled = false, manage = 'https://pay.rev.cat/manage/abc' }) => ({
  subscriber: {
    entitlements: { pro: { expires_date: expires && new Date(expires).toISOString(), product_identifier: product, purchase_date: '2026-10-25T10:00:00Z' } },
    subscriptions: { [product]: { expires_date: expires && new Date(expires).toISOString(), unsubscribe_detected_at: cancelled ? '2026-10-26T10:00:00Z' : null, store: 'rc_billing' } },
    management_url: manage,
  },
});

test('payments off: nothing can be bought and RevenueCat is never asked', async () => {
  const { chrome, fetch } = startWorker(at(25, 14));
  assert.equal((await chrome.send({ type: 'buy', period: 'yearly' })).reason, 'not-open');
  assert.equal((await chrome.send({ type: 'checkPaid' })).reason, 'not-open');
  assert.equal((await chrome.send({ type: 'plan', refresh: true })).payments, false);
  assert.ok(!fetch.calls.some((u) => u.includes('revenuecat')));
});

test('buying opens RevenueCat\'s page for the random ID, then checks every minute until the plan comes through', async () => {
  let paid = false;
  const { chrome, time, fetch } = startWorker(at(25, 14), {}, {}, { payments: RC, revenuecat: () => (paid ? rcCustomer({ expires: at(25, 14).getTime() + 365 * DAY }) : null) });
  const info = await chrome.send({ type: 'plan' });
  assert.equal(info.kind, 'trial');
  assert.deepEqual({ ...info.founding }, { price: 14.99, until: '2026-12-31' });
  const id = chrome._data.plan.userId;
  assert.equal((await chrome.send({ type: 'buy', period: 'weekly' })).reason, 'no-such-plan');
  assert.equal((await chrome.send({ type: 'buy', period: 'yearly' })).ok, true);
  assert.equal(chrome._tabs.at(-1).url, `https://pay.rev.cat/yearlytoken/${id}`);
  assert.equal(chrome._alarms.get('plan:poll').periodInMinutes, 1);

  // Not through yet: still the free week, still checking.
  time.set(at(25, 14, 1));
  chrome.alarms.onAlarm.fire({ name: 'plan:poll' });
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(plain(chrome._data.plan.paid), null);
  assert.ok(chrome._alarms.has('plan:poll'));

  paid = true;
  time.set(at(25, 14, 2));
  const r = await chrome.send({ type: 'checkPaid' });
  assert.equal(r.kind, 'paid');
  assert.equal(r.period, 'yearly');
  assert.equal(chrome._alarms.has('plan:poll'), false, 'stops checking once paid');
  assert.ok(chrome._alarms.has('plan:renew'), 'renewal reminder set for a yearly plan');
  assert.equal(chrome._data.plan.paid.manageUrl, 'https://pay.rev.cat/manage/abc');

  // Only the random ID went to RevenueCat, with the public key.
  const asks = fetch.requests.filter((q) => q.url.includes('revenuecat'));
  assert.ok(asks.length >= 2);
  for (const q of asks) {
    assert.equal(q.url, `https://api.revenuecat.com/v1/subscribers/${id}`);
    assert.equal(q.headers.Authorization, 'Bearer rcb_test_public');
  }
  assert.equal((await chrome.send({ type: 'manage' })).ok, true);
  assert.equal(chrome._tabs.at(-1).url, 'https://pay.rev.cat/manage/abc');
});

test('the founding price is only on offer until its date', async () => {
  const { chrome } = startWorker(at(25, 14), {}, {}, { payments: { ...RC, founding: { ...RC.founding, until: '2026-10-24' } } });
  assert.equal((await chrome.send({ type: 'plan' })).founding, null);
  assert.equal((await chrome.send({ type: 'buy', period: 'founding' })).reason, 'no-such-plan');
  const { chrome: c2 } = startWorker(at(25, 14), {}, {}, { payments: RC });
  await c2.send({ type: 'buy', period: 'founding' });
  assert.match(c2._tabs.at(-1).url, /^https:\/\/pay\.rev\.cat\/foundingtoken\/[0-9a-f-]{36}$/);
});

test('a cancelled plan stays on to its end; an expired one switches off after two days\' grace', async () => {
  const end = at(30, 9).getTime();
  const seed = { plan: { trialStart: at(1, 9).getTime(), userId: 'u1', paid: null } };
  const { chrome, time } = startWorker(at(25, 14), seed, {}, { payments: RC, revenuecat: { u1: rcCustomer({ product: 'tm_monthly', expires: end, cancelled: true }) } });
  const r = await chrome.send({ type: 'checkPaid' });
  assert.equal(r.kind, 'paid');
  assert.equal(r.period, 'monthly');
  assert.equal(r.cancelsAt, end);
  assert.equal((await chrome.send({ type: 'checkout', price: 20, host: 'asos.com' })).locked, undefined);
  time.set(new Date(end + DAY)); // past the end, before the next check: grace
  assert.equal((await chrome.send({ type: 'checkout', price: 20, host: 'asos.com' })).locked, undefined);
  time.set(new Date(end + 3 * DAY));
  assert.equal((await chrome.send({ type: 'checkout', price: 20, host: 'asos.com' })).locked, true);
  const p = await chrome.send({ type: 'plan' });
  assert.equal(p.kind, 'ended');
  assert.equal(p.hadPlan, true);
});

test('RevenueCat out of reach: the last answer stands', async () => {
  const seed = { plan: { trialStart: at(1, 9).getTime(), userId: 'u1', paid: { active: true, period: 'yearly', expiresAt: at(30, 9).getTime() + 300 * DAY, renewsAt: at(30, 9).getTime() + 300 * DAY, checkedAt: at(24, 9).getTime() } } };
  const { chrome } = startWorker(at(25, 14), seed, {}, { payments: RC, revenuecat: { u1: new Error('offline') } });
  assert.equal((await chrome.send({ type: 'checkPaid' })).reason, 'unreachable');
  assert.equal((await chrome.send({ type: 'plan' })).kind, 'paid');
});
