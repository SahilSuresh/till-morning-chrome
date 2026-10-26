const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { reader } = load(['src/shared/reader.js']).TM;
const lines = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean);

test('reads the total, not the subtotal or delivery', () => {
  assert.equal(reader.findTotal(lines('Subtotal £80.00\nDelivery £3.99\nTotal\n£83.99')), 83.99);
  assert.equal(reader.findTotal(lines('Total (2 items)\n£40.00\nSaving £5.00')), 40);
});

test("Shopify's one-page checkout: the currency on its own line", () => {
  assert.equal(reader.findTotal(lines('Subtotal\n£140.00\nShipping\n£8.50\nTotal\nGBP\n£148.50')), 148.5);
  assert.equal(reader.findTotal(lines('Total\nUSD $59.00')), 59);
  // Any other three capitals still stop the look-ahead.
  assert.equal(reader.findTotal(lines('Total\nVAT\n£3.33')), null);
});

test('takes the price you pay after a struck-through one', () => {
  assert.equal(reader.findTotal(lines('Total £100.00 £86.50')), 86.5);
});

test('a £1,234 basket is a thousand pounds, not £1.23', () => {
  assert.equal(reader.findTotal(lines('Order total: £1,234.00')), 1234);
  assert.equal(reader.findTotal(lines('Total to pay\n£2,049')), 2049);
  assert.deepEqual([...reader.amounts('€12,50')], [12.5]);
  assert.deepEqual([...reader.amounts('Total £5, was £6')], [5, 6]);
});

test('no total line, no guess (product grids have too many prices)', () => {
  assert.equal(reader.findTotal(lines('Dress £25.00\nShoes £40.00\nBag £18.00')), null);
});

test('counts items', () => {
  assert.equal(reader.itemCount(lines('Bag (3)')), 3);
  assert.equal(reader.itemCount(lines('You have 2 items in your basket')), 2);
  assert.equal(reader.itemCount(lines('Checkout')), undefined);
});

test('tells checkout, confirmation and other pages apart', () => {
  assert.equal(reader.pageKind('https://www.asos.com/checkout', 'Delivery address\nPlace order'), 'checkout');
  assert.equal(reader.pageKind('https://www.asos.com/bag', 'Your bag'), 'checkout');
  assert.equal(reader.pageKind('https://shop.example/review', 'Review\nPlace your order'), 'checkout');
  assert.equal(
    reader.pageKind('https://www.asos.com/checkout/success', 'Thank you for your order\nOrder number: 12345678\nTotal £40.00'),
    'confirmation',
  );
  assert.equal(reader.pageKind('https://www.next.co.uk/x', 'Thank you for your order! Your order has been placed.'), 'confirmation');
  assert.equal(reader.pageKind('https://www.asos.com/', 'New in'), 'other');
});

test('a product page with "Buy now" is not a checkout', () => {
  assert.equal(reader.pageKind('https://www.amazon.co.uk/dp/B0TEST', 'Add to basket\nBuy Now\nTotal price: £45.98'), 'other');
});

test('an order-tracking page is not an order confirmation', () => {
  assert.equal(reader.pageKind('https://www.argos.co.uk/orders/track', 'Track your order\nEnter your order number below'), 'other');
});

test('names the pay-later provider', () => {
  assert.equal(reader.payLater('Pay in 3 with Klarna. No fees.'), 'Klarna');
  assert.equal(reader.payLater('4 payments with Clearpay'), 'Clearpay');
  assert.equal(reader.payLater('PayPal Pay in 3'), 'PayPal Pay in 3');
  assert.equal(reader.payLater('Pay with PayPal'), null);
  assert.equal(reader.payLater('Card ending 4242'), null);
});

test('readPage gives the card what it needs', () => {
  const page = reader.readPage('https://www.asos.com/checkout', 'Checkout\nBag (2)\nSubtotal £80.00\nDelivery £6.50\nTotal\n£86.50\nPay in 3 with Klarna\nPlace order');
  assert.deepEqual({ ...page }, { kind: 'checkout', total: 86.5, items: 2, payLater: 'Klarna', ref: null });
  assert.equal(reader.readPage('https://www.asos.com/men', 'Total £5.00').total, null);
});

test('finds the order number on a thank-you page, and only there', () => {
  const thanks = 'Thank you for your order\nOrder number: 10045678\nTotal £86.50\nPaid with Klarna';
  const page = reader.readPage('https://www.asos.com/checkout/confirmation', thanks);
  assert.equal(page.kind, 'confirmation');
  assert.equal(page.ref, '10045678');
  assert.equal(page.total, 86.5);
  assert.equal(reader.orderRef('Your order reference is AB-12345.'), 'AB-12345');
  assert.equal(reader.orderRef('Enter your order number below'), null);
});

test('"Total (excluding delivery)" is still the total, on one line or three', () => {
  assert.equal(reader.findTotal(lines('My bag (2 item)\n£17.00\nTotal (excluding delivery):\n£17.00')), 17);
  assert.equal(reader.findTotal(lines('Summary\nTotal\n(Excluding delivery)\n£17.50\nCheckout securely')), 17.5);
  assert.equal(reader.findTotal(lines('Total inc. VAT £20.00')), 20);
  // A delivery or savings line stays out, brackets or not.
  assert.equal(reader.findTotal(lines('Delivery total (inc VAT) £3.99')), null);
  assert.equal(reader.findTotal(lines('Total savings (£5)\n£5.00')), null);
});

test('order confirmation addresses of the 30 big shops', () => {
  const at = (u) => { const x = new URL(u); return reader.CONFIRM_PATH.test(x.pathname + x.search); };
  // Seen in the shops' own code on 26 Oct 2026.
  for (const u of [
    'https://checkout.boohoo.com/order-confirmation/12345678',
    'https://www.selfridges.com/GB/en/app/checkout/order-confirmation/123456',
    'https://www.marksandspencer.com/MSResOrderConfirmationCmd?storeId=10151',
    'https://www.primark.com/en-gb/order-confirmation',
    'https://www.zara.com/uk/en/shop/123/order/confirmation',
    'https://www.just-eat.co.uk/order-confirmation',
    'https://www.next.co.uk/secure/checkout/complete',
    'https://deliveroo.co.uk/orders/123456/status',
    'https://www.ubereats.com/gb/orders/5c1f0a3e-1d2b-4c5d-9e8f-0a1b2c3d4e5f',
    'https://www.jdsports.co.uk/confirmation',
    'https://www.nike.com/gb/checkout/confirmation',
    'https://www.shein.co.uk/pay/result/success?billno=ABC123',
    'https://www.temu.com/bgp_guest_pay_success.html',
  ]) assert.ok(at(u), u);
  for (const u of ['https://www.jdsports.co.uk/cart/', 'https://www.selfridges.com/GB/en/app/checkout/secure', 'https://pay.prettylittlething.com/checkout']) assert.ok(!at(u), u);
});

test('saved pages from the 30 big shops read as they did on the page', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = path.join(__dirname, 'fixtures', 'shops', 'text');
  const read = (f) => { const [url, ...rest] = fs.readFileSync(path.join(dir, f), 'utf8').split('\n'); return reader.readPage(url, rest.join('\n')); };
  // [file, total, items]: what the page itself showed as the total and the number of things.
  for (const [f, total, items] of [
    ['boohoo-basket.txt', 7.99, 2], ['plt-basket.txt', 10.29, 2], ['jd-basket.txt', 27, 2], ['jd-checkout.txt', 27, 2],
    ['ms-basket.txt', 17.5, 2], ['primark-basket.txt', 17, 2], ['selfridges-basket.txt', 17, 2], ['selfridges-checkout2.txt', 17, 2],
    // Sign-in and guest steps show no total, and Lookfantastic's basket shows only a subtotal: no card.
    ['boohoo-checkout.txt', null, undefined], ['plt-checkout.txt', null, undefined], ['lookfantastic-checkout.txt', null, undefined],
    ['lookfantastic-basket.txt', null, 2],
  ]) {
    const r = read(f);
    assert.equal(r.total, total, f);
    assert.equal(r.items, items, f);
    assert.notEqual(r.kind, 'confirmation', f);
  }
});
