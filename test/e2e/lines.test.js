// The basket reader behind "Take one out to fit", on basket layouts the big shops use: a list
// with pictures and a "You might also like" row, a table, Shopify's order summary (quantity badge,
// price split over spans) and a plain list without pictures. Plain Chromium, no extension: the
// reader is loaded into each page.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const FIX = path.join(__dirname, '..', 'fixtures');
let server, port, browser;

test.before(async () => {
  server = http.createServer((req, res) => {
    const file = path.join(FIX, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(FIX) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  browser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--no-proxy-server'] });
});
test.after(async () => { await browser?.close(); server?.close(); });

async function readLines(file, opts) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`http://127.0.0.1:${port}/${file}`);
  for (const f of ['src/shared/reader.js', 'src/shared/ledger.js', 'src/content/lines.js']) await page.addScriptTag({ path: path.join(ROOT, f) });
  const out = await page.evaluate((o) => {
    const lines = globalThis.TM.lines.read(document, o);
    return lines && lines.map((l) => ({ name: l.name, price: l.price, qty: l.qty }));
  }, opts);
  return { page, lines: out };
}

test('a basket list with pictures: three lines, not the "You might also like" row', async () => {
  const { page, lines } = await readLines('fit-checkout.html', { total: 54.99, items: 4 });
  assert.deepEqual(lines, [
    { name: 'Ribbed vest in white', price: 12, qty: 1 },
    { name: 'Satin midi dress in emerald', price: 31, qty: 1 },
    { name: 'Pearl hair clips, pack of 3', price: 8, qty: 2 },
  ]);
  await page.close();
});

test('a basket table, with a quantity column', async () => {
  const { page, lines } = await readLines('lines/table.html', { total: 69.97 });
  assert.deepEqual(lines, [
    { name: 'Wireless mouse', price: 19.99, qty: 1 },
    { name: 'USB-C cable, 2 m', price: 15.98, qty: 2 },
    { name: 'Laptop stand', price: 34, qty: 1 },
  ]);
  await page.close();
});

test("Shopify's order summary: quantity badge on the picture, price split over spans", async () => {
  const { page, lines } = await readLines('lines/shopify.html', { total: 80.95 });
  assert.deepEqual(lines, [{ name: 'Linen shirt', price: 58, qty: 2 }, { name: 'Canvas tote bag', price: 18, qty: 1 }]);
  await page.close();
});

test('a plain list without pictures', async () => {
  const { page, lines } = await readLines('lines/text.html', { total: 41, items: 2 });
  assert.deepEqual(lines, [{ name: 'Satin midi dress', price: 31.01, qty: 1 }, { name: 'Faux leather belt', price: 6, qty: 1 }]);
  await page.close();
});

test("lines that don't add up to the total give nothing, rather than a wrong suggestion", async () => {
  const { page, lines } = await readLines('fit-checkout.html', { total: 140, items: 4 });
  assert.equal(lines, null);
  const wrongCount = await readLines('fit-checkout.html', { total: 54.99, items: 7 });
  assert.equal(wrongCount.lines, null);
  await page.close();
  await wrongCount.page.close();
});

test('the highlight rings the line on top of the page, and goes when the line is taken out', async () => {
  const { page } = await readLines('fit-checkout.html', { total: 54.99, items: 4 });
  const ring = await page.evaluate(async () => {
    const [vest] = globalThis.TM.lines.read(document, { total: 54.99, items: 4 });
    globalThis.TM.lines.highlight(vest.el, 'Take this one out to fit');
    await new Promise((r) => setTimeout(r, 300));
    const host = document.querySelector('[data-till-morning-fit]');
    const r = vest.el.getBoundingClientRect();
    const before = { there: !!host, line: { top: Math.round(r.top), left: Math.round(r.left) } };
    vest.el.remove(); // the shopper takes it out
    await new Promise((r2) => setTimeout(r2, 200));
    return { ...before, after: !!document.querySelector('[data-till-morning-fit]') };
  });
  assert.equal(ring.there, true);
  assert.equal(ring.after, false, 'the ring goes with the line');
  // The shop's basket itself is untouched until the shopper changes it.
  await page.close();
});
