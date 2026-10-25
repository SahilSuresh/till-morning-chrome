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
  assert.deepEqual(r.overBudget, { times: 2, parked: 1, wentAhead: 1 });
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
