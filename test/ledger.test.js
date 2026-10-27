const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { ledger } = load(['src/shared/ledger.js']).TM;
const at = (m, d, h = 12) => new Date(2026, m - 1, d, h).getTime();
const short = (t) => ledger.SHORT(new Date(t));
const plain = (v) => JSON.parse(JSON.stringify(v));

test('the budget month runs payday to payday', () => {
  const p = ledger.month(new Date(at(10, 25)), 28);
  assert.equal(p.label, '28 Sep to 27 Oct');
  assert.equal(p.name, 'October');
  assert.equal(ledger.resets(p), 'resets on payday, Wed 28 Oct');
  assert.equal(ledger.month(new Date(at(10, 28, 0)), 28).name, 'November');
  const cal = ledger.month(new Date(at(10, 25)), 1);
  assert.equal(cal.label, '1 Oct to 31 Oct');
  assert.equal(ledger.resets(cal), 'resets Sun 1 Nov');
  assert.equal(ledger.month(new Date(at(10, 25)), 31).payday, 28);
});

test('the week runs Monday to Sunday', () => {
  assert.equal(ledger.week(new Date(at(10, 25))).label, '19 Oct to 25 Oct');
  assert.equal(ledger.week(new Date(at(10, 26))).label, '26 Oct to 1 Nov');
});

test('Klarna Pay in 3: £86.50 is £28.84 today, then £28.83 a month apart', () => {
  const p = ledger.plan(86.5, 'Klarna', at(10, 24));
  assert.deepEqual(plain(p.map((i) => i.amount)), [28.84, 28.83, 28.83]);
  assert.deepEqual(plain(p.map((i) => short(i.due))), ['24 Oct', '24 Nov', '24 Dec']);
});

test('Clearpay is four payments two weeks apart; card payments have no plan', () => {
  const p = ledger.plan(40, 'Clearpay', at(10, 20));
  assert.deepEqual(plain(p.map((i) => i.amount)), [10, 10, 10, 10]);
  assert.deepEqual(plain(p.map((i) => short(i.due))), ['20 Oct', '3 Nov', '17 Nov', '1 Dec']);
  assert.equal(ledger.plan(40, null), null);
});

const orders = [
  { id: 'k', host: 'asos.com', total: 86.5, at: at(10, 24), status: 'counted', payLater: 'Klarna', plan: ledger.plan(86.5, 'Klarna', at(10, 24)) },
  { id: 'c', host: 'deliveroo.co.uk', total: 40, at: at(10, 20), status: 'counted', payLater: 'Clearpay', plan: ledger.plan(40, 'Clearpay', at(10, 20)) },
  { id: 'r', host: 'zara.com', total: 49.99, at: at(10, 2), status: 'returned', returnedAt: at(10, 18) },
  { id: 'n', host: 'boots.com', total: 12, at: at(10, 22), status: 'not-order' },
  { id: 'old', host: 'next.co.uk', total: 30, at: at(9, 20), status: 'counted' },
  { id: 'b', host: 'boots.com', total: 20.7, at: at(10, 23), status: 'counted', source: 'manual' },
];

test('spent counts orders in the month, not returns or "not an order"', () => {
  assert.equal(ledger.spent(orders, ledger.month(new Date(at(10, 25)), 28)), 147.2);
});

test('still to pay later adds up every instalment after today, across plans', () => {
  assert.deepEqual(plain(ledger.stillToPay(orders, at(10, 25))), { amount: 87.66, plans: 2 });
});

test('over budget: monthly first, then the per-order limit', () => {
  assert.deepEqual(plain(ledger.over(35, { monthly: 150 }, 120)), { kind: 'monthly', by: 5, left: 30 });
  assert.deepEqual(plain(ledger.over(35, { perOrder: 30 }, 0)), { kind: 'perOrder', by: 5, cap: 30 });
  assert.deepEqual(plain(ledger.over(35, { monthly: 500, perOrder: 30 }, 100)), { kind: 'perOrder', by: 5, cap: 30 });
  assert.equal(ledger.over(20, { monthly: 150, perOrder: 30 }, 100), null);
  assert.equal(ledger.over(20, { monthly: null, perOrder: null }, 100), null);
});

test('shop types for the bundled shops, "Other" for the rest', () => {
  assert.equal(ledger.shopType('asos.com'), 'Fashion');
  assert.equal(ledger.shopType('uk.boohoo.com'), 'Fashion');
  assert.equal(ledger.shopType('deliveroo.co.uk'), 'Takeaway');
  assert.equal(ledger.shopType('notasos.com'), 'Other');
});

test('the report adds up the month', () => {
  const data = {
    orders,
    budget: { monthly: 150 },
    moments: [{ at: at(10, 22), outcome: 'parked' }, { at: at(10, 23), outcome: 'sure' }, { at: at(9, 1), outcome: 'sure' }],
    parked: [
      { kind: 'park', parkedAt: at(10, 21), status: 'let-go' },
      { kind: 'park', parkedAt: at(10, 22), status: 'opened' },
      { kind: 'remind', parkedAt: at(10, 22), status: 'let-go' },
    ],
  };
  const r = plain(ledger.report(data, ledger.month(new Date(at(10, 25)), 28), at(10, 25)));
  assert.equal(r.total, 147.2);
  assert.equal(r.budget, 150);
  assert.equal(r.left, 2.8);
  assert.deepEqual(r.byType, [
    { type: 'Fashion', amount: 86.5 }, { type: 'Takeaway', amount: 40 }, { type: 'Beauty and chemist', amount: 20.7 },
  ]);
  assert.deepEqual(r.overBudget, { times: 2, parked: 1, wentAhead: 1, tookOneOut: 0 });
  assert.deepEqual(r.sleptOn, { baskets: 2, letGo: 1 });
  assert.deepEqual(r.sentBack, { orders: 1, amount: 49.99 });
  assert.deepEqual(plain(r.orders.map((o) => o.id)), ['k', 'b', 'c', 'r']);
  assert.equal(plain(ledger.report(data, ledger.week(new Date(at(10, 25))), at(10, 25))).budget, null);
});

test('order numbers become a short tag', () => {
  assert.equal(ledger.tag('asos.com:10045678'), ledger.tag('asos.com:10045678'));
  assert.notEqual(ledger.tag('asos.com:10045678'), ledger.tag('asos.com:10045679'));
  assert.doesNotMatch(ledger.tag('asos.com:10045678'), /10045678/);
});

test('one name per shop, whatever the subdomain', () => {
  assert.equal(ledger.shopOf('uk.boohoo.com'), 'boohoo.com');
  assert.equal(ledger.shopOf('www.asos.com'), 'asos.com');
  assert.equal(ledger.shopOf('m.ebay.co.uk'), 'ebay.co.uk');
  assert.equal(ledger.shopOf('www.example-shop.co.uk'), 'example-shop.co.uk');
});

// ---- Take one out to fit ------------------------------------------------------------------------------

test('take one out to fit: the cheapest single thing that gets the basket under', () => {
  const lines = [{ name: 'Satin midi dress', price: 31.01, qty: 1 }, { name: 'Ribbed vest', price: 12, qty: 1 }, { name: 'Hair clips', price: 4, qty: 1 }];
  assert.deepEqual(plain(ledger.fit(lines, 5)), { index: 1, name: 'Ribbed vest', each: 12, qty: 1, under: 7 });
  assert.equal(ledger.fit(lines, 3.5).name, 'Hair clips');
  assert.equal(ledger.fit(lines, 31.01).name, 'Satin midi dress', 'exactly the amount over still fits');
  assert.equal(ledger.fit(lines, 40), null, 'no one thing covers it');
});

test('take one out to fit: one of two the same counts as one thing; a single item never', () => {
  assert.deepEqual(plain(ledger.fit([{ name: 'Socks', price: 16, qty: 2 }], 5)), { index: 0, name: 'Socks', each: 8, qty: 2, under: 3 });
  assert.equal(ledger.fit([{ name: 'Coat', price: 120, qty: 1 }], 5), null, 'taking it out would empty the basket');
  assert.equal(ledger.fit([], 5), null);
  assert.equal(ledger.fit(null, 5), null);
  assert.equal(ledger.fit([{ name: 'A', price: 10 }, { name: 'B', price: 10 }], 0), null, 'not over, nothing to take out');
});

// ---- No-buy month -------------------------------------------------------------------------------------

test('a no-buy month starting on the 1st is that calendar month', () => {
  const p = ledger.noBuyPeriod(new Date(2027, 0, 1, 15));
  assert.equal(new Date(p.from).toDateString(), new Date(2027, 0, 1).toDateString());
  assert.equal(new Date(p.to).toDateString(), new Date(2027, 1, 1).toDateString());
  const nb = { ...p, types: ['Fashion', 'Takeaway'], setAt: at(1, 1) };
  const st = ledger.noBuy(nb, new Date(2027, 0, 9, 22).getTime());
  assert.equal(st.state, 'on');
  assert.equal(st.name, 'No-buy January');
  assert.equal(st.day, 9);
  assert.equal(st.of, 31);
  assert.equal(st.until, '1 February');
  assert.equal(st.later, 'February');
  assert.equal(ledger.noBuy(nb, new Date(2027, 1, 1, 0, 0).getTime()), null, 'over at midnight on the 1st');
});

test('a no-buy month from any day runs to the same day next month, clamped to the month\'s end', () => {
  const p = ledger.noBuyPeriod(new Date(2027, 0, 31, 9));
  assert.equal(new Date(p.to).toDateString(), new Date(2027, 1, 28).toDateString());
  const st = ledger.noBuy({ ...p, types: ['Fashion'] }, new Date(2027, 1, 1, 12).getTime());
  assert.equal(st.name, 'No-buy month');
  assert.equal(st.day, 2);
  assert.equal(st.later, '28 Feb');
});

test('no-buy month: paused shop types, upcoming months and bad records', () => {
  const nb = { ...ledger.noBuyPeriod(new Date(2026, 10, 1)), types: ['Fashion', 'Takeaway'] };
  const nov = new Date(2026, 10, 3, 20).getTime();
  assert.equal(ledger.paused(nb, 'zara.com', nov), 'Fashion');
  assert.equal(ledger.paused(nb, 'uk.deliveroo.co.uk', nov), 'Takeaway');
  assert.equal(ledger.paused(nb, 'boots.com', nov), null, 'not picked, so it goes through');
  assert.equal(ledger.paused(nb, 'some-other-shop.co.uk', nov), null);
  assert.equal(ledger.paused({ ...nb, types: ['Other'] }, 'some-other-shop.co.uk', nov), 'Other');
  const soon = ledger.noBuy(nb, new Date(2026, 9, 26).getTime());
  assert.equal(soon.state, 'soon');
  assert.equal(soon.starts, '1 November');
  assert.equal(ledger.paused(nb, 'zara.com', new Date(2026, 9, 26).getTime()), null, 'not started yet');
  assert.equal(ledger.noBuy(null), null);
  assert.equal(ledger.noBuy({ from: 1, to: 2, types: [] }), null);
});

test('the report counts no-buy baskets and "took one out" apart from over-budget checks', () => {
  const p = ledger.month(new Date(at(10, 25)), 1);
  const moments = [
    { at: at(10, 3), outcome: 'parked' },
    { at: at(10, 4), outcome: 'fit', kind: 'over' },
    { at: at(10, 5), kind: 'nobuy', outcome: 'saved' },
    { at: at(10, 6), kind: 'nobuy', outcome: 'essential' },
    { at: at(10, 7), kind: 'nobuy', outcome: 'saved' },
  ];
  const r = ledger.report({ orders: [], parked: [], moments, budget: null }, p, at(10, 25));
  assert.deepEqual(plain(r.overBudget), { times: 2, parked: 1, wentAhead: 0, tookOneOut: 1 });
  assert.deepEqual(plain(r.noBuy), { saved: 2, essential: 1 });
});

// ---- Help at checkout and on the Spending page ----------------------------------------------------

test('what is left a day till the month resets', () => {
  const p = ledger.month(new Date(at(10, 23, 21)), 28); // Fri 23 Oct, resets Wed 28 Oct
  assert.equal(ledger.daysLeft(p, at(10, 23, 21)), 5);
  assert.deepEqual(plain(ledger.perDay(200, p, at(10, 23, 21))), { days: 5, each: 40 });
  assert.equal(ledger.daysLeft(p, at(10, 27, 23)), 1, 'the last day counts as one');
  assert.deepEqual(plain(ledger.perDay(-20, p, at(10, 23))), { days: 5, each: 0 });
});

test('this point last month, and nothing to compare in a first month', () => {
  const p = ledger.month(new Date(at(10, 10)), 1); // October, day 10
  const orders = [
    { id: 'a', host: 'asos.com', total: 50, at: at(9, 4), status: 'counted' },
    { id: 'b', host: 'asos.com', total: 30, at: at(9, 20), status: 'counted' }, // after this point in September
    { id: 'c', host: 'zara.com', total: 90, at: at(10, 3), status: 'counted' },
  ];
  const v = ledger.lastTime(orders, p, at(10, 10));
  assert.deepEqual(plain(v), { name: 'September', then: 50, diff: 40 });
  assert.equal(ledger.lastTimeText(v), '£40 more than at this point in September');
  assert.equal(ledger.lastTimeText({ name: 'September', then: 90, diff: -12.5 }), '£12.50 less than at this point in September');
  assert.equal(ledger.lastTimeText({ name: 'last week', then: 10, diff: 0.4 }), 'about the same as at this point last week');
  assert.equal(ledger.lastTime(orders.slice(2), p, at(10, 10)), null, 'no orders last month: no comparison');
  const w = ledger.week(new Date(at(10, 28)));
  assert.equal(ledger.lastTime([{ id: 'd', host: 'x.com', total: 5, at: at(10, 20), status: 'counted' }], w, at(10, 28)).name, 'last week');
});

test('top shops by what was spent there', () => {
  const p = ledger.month(new Date(at(10, 20)), 1);
  const orders = [
    { id: '1', host: 'www.amazon.co.uk', total: 12.5, at: at(10, 2), status: 'counted' },
    { id: '2', host: 'amazon.co.uk', total: 30, at: at(10, 9), status: 'counted' },
    { id: '3', host: 'asos.com', total: 60, at: at(10, 11), status: 'counted' },
    { id: '4', host: 'asos.com', total: 99, at: at(10, 12), status: 'returned' },
    { id: '5', host: 'Corner shop', total: 4, at: at(10, 12), status: 'counted' },
    { id: '6', host: 'boots.com', total: 8, at: at(9, 12), status: 'counted' },
  ];
  assert.deepEqual(plain(ledger.topShops(orders, p)), [
    { shop: 'asos.com', amount: 60, orders: 1 },
    { shop: 'amazon.co.uk', amount: 42.5, orders: 2 },
    { shop: 'Corner shop', amount: 4, orders: 1 },
  ]);
});

test('the next pay-later payment, with same-day payments added up', () => {
  const orders = [
    { id: '1', host: 'asos.com', total: 86.5, at: at(10, 24), status: 'counted', plan: ledger.plan(86.5, 'Klarna', at(10, 24)) },
    { id: '2', host: 'zara.com', total: 30, at: at(10, 24), status: 'counted', plan: ledger.plan(30, 'Klarna', at(10, 24)) },
    { id: '3', host: 'next.co.uk', total: 40, at: at(10, 24), status: 'returned', plan: ledger.plan(40, 'Klarna', at(10, 24)) },
  ];
  const n = ledger.nextDue(orders, at(10, 27));
  assert.equal(n.amount, 38.83);
  assert.equal(n.plans, 2);
  assert.equal(short(n.due), '24 Nov');
  assert.equal(ledger.nextDue([], at(10, 27)), null);
});

test('the checkout card gets a few facts from your own log', () => {
  const now = at(10, 23, 21);
  const data = {
    budget: { monthly: 400, perOrder: null, payday: 28 },
    orders: [
      { id: '1', host: 'www.amazon.co.uk', total: 22.1, at: at(10, 2), status: 'counted' },
      { id: '2', host: 'amazon.co.uk', total: 20, at: at(10, 21), status: 'counted' },
      { id: '3', host: 'amazon.co.uk', total: 15, at: at(10, 5), status: 'returned' },
      { id: '4', host: 'asos.com', total: 86.5, at: at(10, 10), status: 'counted', payLater: 'Klarna', plan: ledger.plan(86.5, 'Klarna', at(10, 10)) },
    ],
    parked: [
      { id: 'p1', kind: 'park', host: 'www.amazon.co.uk', status: 'let-go' },
      { id: 'p2', kind: 'park', host: 'amazon.co.uk', status: 'let-go' },
      { id: 'p3', kind: 'park', host: 'amazon.co.uk', status: 'opened' },
      { id: 'p4', kind: 'park', host: 'amazon.co.uk', status: 'waiting' },
      { id: 'p5', kind: 'remind', host: 'amazon.co.uk', status: 'let-go' },
    ],
  };
  const f = plain(ledger.checkoutFacts(data, 'www.amazon.co.uk', 15.97, now));
  assert.deepEqual(f.map((x) => x.key), ['slept', 'shop', 'budget', 'later']);
  assert.equal(f[0].text, 'You let go 2 of the 3 baskets you parked here');
  assert.equal(f[1].text, 'Your 3rd order here in October');
  assert.equal(f[1].sub, '£42.10 at amazon.co.uk so far, the last one 2 days ago');
  // £400 - £128.60 spent - £15.97 = £255.43 for 5 days (23 to 27 Oct)
  assert.equal(f[2].text, 'After this: £255.43 for 5 days');
  assert.equal(f[2].sub, 'about £51.09 a day till Wed 28 Oct');
  assert.equal(f[3].text, 'You still owe £57.66 on pay-later');
  assert.equal(f[3].sub, 'next £28.83 on Tue 10 Nov');

  const over = plain(ledger.checkoutFacts(data, 'amazon.co.uk', 500, now, { over: true }));
  assert.equal(over.some((x) => x.key === 'budget'), false, 'the over-budget card already shows the budget');
});

test('without a budget the card says what the month comes to; a new shop says nothing about it', () => {
  const now = at(10, 23, 21);
  const orders = [
    { id: '1', host: 'zara.com', total: 30, at: at(9, 2), status: 'counted' },
    { id: '2', host: 'zara.com', total: 50, at: at(10, 2), status: 'counted' },
    { id: '3', host: 'zara.com', total: 40, at: at(10, 9), status: 'returned' },
  ];
  const f = plain(ledger.checkoutFacts({ orders, parked: [], budget: { monthly: null, payday: 1 } }, 'shop.example', 20, now));
  assert.deepEqual(f.map((x) => x.key), ['month']);
  assert.equal(f[0].text, 'With this, October comes to £70');
  assert.equal(f[0].sub, 'so far £20 more than at this point in September');
  const z = plain(ledger.checkoutFacts({ orders, parked: [], budget: null }, 'www.zara.com', 20, now));
  assert.deepEqual(z.map((x) => x.key), ['shop', 'month', 'returns']);
  assert.equal(z[2].text, 'You sent back 1 of your 3 orders from zara.com');
  assert.equal(z[2].sub, 'worth a second look at the sizes');
  assert.deepEqual(plain(ledger.checkoutFacts({ orders: [], parked: [] }, 'x.com', 20, now)), [], 'nothing in the log: nothing to say');
  const one = [{ id: '1', host: 'boots.com', total: 12, at: at(10, 20), status: 'counted' }];
  assert.equal(ledger.checkoutFacts({ orders: one, parked: [] }, 'x.com', 20, now)[0].sub, '£12 so far');
});

test('the report adds what is left a day, last time, top shops and the next payment', () => {
  const now = at(10, 23, 21);
  const p = ledger.month(new Date(now), 28);
  const orders = [
    { id: '1', host: 'asos.com', total: 100, at: at(10, 1), status: 'counted' },
    { id: '2', host: 'asos.com', total: 25, at: at(9, 1), status: 'counted' },
  ];
  const r = ledger.report({ orders, budget: { monthly: 300, payday: 28 } }, p, now);
  assert.deepEqual(plain(r.pace), { days: 5, each: 40 });
  assert.equal(r.vs.name, 'September');
  assert.equal(r.vs.diff, 75);
  assert.equal(r.top[0].shop, 'asos.com');
  assert.equal(r.nextDue, null);
  assert.equal(ledger.report({ orders, budget: { monthly: 50, payday: 28 } }, p, now).pace, null, 'over: no per-day');
});
