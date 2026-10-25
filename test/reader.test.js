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
