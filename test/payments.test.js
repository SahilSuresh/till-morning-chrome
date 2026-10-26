const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { payments } = load(['src/shared/payments.js']).TM;
const cfg = { apiKey: 'rcb_x', entitlement: 'pro', links: { monthly: 'https://pay.rev.cat/m', yearly: 'https://pay.rev.cat/y/' } };
const now = new Date('2026-10-26T12:00:00Z').getTime();
const plain = (v) => JSON.parse(JSON.stringify(v));

test('checkout links end with the random ID', () => {
  assert.equal(payments.checkoutUrl(cfg, 'monthly', 'abc-123'), 'https://pay.rev.cat/m/abc-123');
  assert.equal(payments.checkoutUrl(cfg, 'yearly', 'abc-123'), 'https://pay.rev.cat/y/abc-123');
  assert.equal(payments.checkoutUrl(cfg, 'weekly', 'abc-123'), null);
  assert.equal(payments.checkoutUrl(cfg, 'founding', 'abc-123'), null, 'no founding offer set');
  assert.equal(payments.checkoutUrl(cfg, 'yearly', ''), null);
});

test('the status request sends the ID in the address and the public key, nothing else', () => {
  const r = payments.statusRequest(cfg, 'abc 123');
  assert.equal(r.url, 'https://api.revenuecat.com/v1/subscribers/abc%20123');
  assert.deepEqual(plain(r.headers), { Authorization: 'Bearer rcb_x', Accept: 'application/json', 'X-Platform': 'web' });
});

const answer = (ent, sub = {}, manage = null) => ({ subscriber: { entitlements: ent ? { pro: ent } : {}, subscriptions: { [ent ? ent.product_identifier : 'x']: sub }, management_url: manage } });

test('reading RevenueCat: active yearly, cancelled monthly, expired, refunded, never bought', () => {
  const yearly = payments.parse(cfg, answer({ expires_date: '2027-10-25T10:00:00Z', product_identifier: 'tm_yearly' }, {}, 'https://m'), now);
  assert.equal(yearly.active, true);
  assert.equal(yearly.period, 'yearly');
  assert.equal(yearly.renewsAt, new Date('2027-10-25T10:00:00Z').getTime());
  assert.equal(yearly.cancelsAt, null);
  assert.equal(yearly.manageUrl, 'https://m');

  const cancelled = payments.parse(cfg, answer({ expires_date: '2026-11-20T10:00:00Z', product_identifier: 'tm_monthly' }, { unsubscribe_detected_at: '2026-10-26T09:00:00Z' }), now);
  assert.equal(cancelled.active, true);
  assert.equal(cancelled.period, 'monthly');
  assert.equal(cancelled.renewsAt, null);
  assert.equal(cancelled.cancelsAt, new Date('2026-11-20T10:00:00Z').getTime());

  assert.equal(payments.parse(cfg, answer({ expires_date: '2026-10-01T10:00:00Z', product_identifier: 'tm_monthly' }), now).active, false);
  assert.equal(payments.parse(cfg, answer({ expires_date: '2027-10-01T10:00:00Z', product_identifier: 'tm_yearly' }, { refunded_at: '2026-10-20T00:00:00Z' }), now).active, false);
  assert.equal(payments.parse(cfg, answer(null), now), null);
  assert.equal(payments.parse(cfg, {}, now), null);
});

test('the founding price: on offer until the end of its last day', () => {
  const f = { ...cfg, founding: { link: 'https://pay.rev.cat/f', price: 14.99, until: '2026-12-31' } };
  assert.deepEqual(plain(payments.founding(f, new Date(2026, 11, 31, 22).getTime())), { price: 14.99, until: '2026-12-31' });
  assert.equal(payments.founding(f, new Date(2027, 0, 1, 0, 1).getTime()), null);
  assert.equal(payments.checkoutUrl(f, 'founding', 'id1', new Date(2026, 10, 1).getTime()), 'https://pay.rev.cat/f/id1');
});
