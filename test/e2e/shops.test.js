// The basket reader on cut-down copies of real basket pages from the reader test on the 30 big
// shops (26 Oct 2026): the shop's own markup with scripts, styles and hidden parts taken out. The
// totals and item counts are the ones the pages showed. Plain Chromium, no extension.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const FIX = path.join(__dirname, '..', 'fixtures', 'shops');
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
  const lines = await page.evaluate((o) => {
    const l = globalThis.TM.lines.read(document, o);
    return l && l.map((x) => ({ name: x.name, price: x.price, qty: x.qty }));
  }, opts);
  await page.close();
  return lines;
}

test('JD: two lines with pictures, not the "You might also like" row', async () => {
  assert.deepEqual(await readLines('jd-basket.html', { total: 27, items: 2 }), [
    { name: 'adidas Originals 3-Pack Crew Socks', price: 13, qty: 1 },
    { name: 'Nike 3-Pack Cushioned Crew Socks', price: 14, qty: 1 },
  ]);
});

test("boohoo: each line in a wrapper of its own, the product's name rather than the brand above it", async () => {
  assert.deepEqual(await readLines('boohoo-basket.html', { total: 7.99, items: 2 }), [
    { name: 'Chunky Gold Hair Cuff', price: 2.4, qty: 1 },
    { name: 'Large Pearl Claw Clip', price: 3.6, qty: 1 },
  ]);
});

test('PrettyLittleThing: the price paid, not the struck-through one', async () => {
  // The shop's style sheet shows these names in capitals; the copy has no style sheet.
  assert.deepEqual(await readLines('plt-basket.html', { total: 10.29, items: 2 }), [
    { name: 'Print Satin Head Scarf', price: 4.8, qty: 1 },
    { name: 'Studded Jersey Headband', price: 3.5, qty: 1 },
  ]);
});

test('Selfridges: the product, not the brand both lines share', async () => {
  assert.deepEqual(await readLines('selfridges-basket.html', { total: 17, items: 2 }), [
    { name: 'Tutu Star Set of Five Hair Clips', price: 8, qty: 1 },
    { name: 'Ballerina Set of Five Woven Hair Clips', price: 9, qty: 1 },
  ]);
});

test('M&S: lines in wrappers of their own', async () => {
  const lines = await readLines('ms-basket.html', { total: 17.5, items: 2 });
  assert.deepEqual(lines.map((l) => [l.price, l.qty]), [[10, 1], [7.5, 1]]);
  assert.match(lines[0].name, /2 Pack Burgundy Claws/);
  assert.match(lines[1].name, /5 Pack Brown Scrunchies/);
});

test('Primark: names that start with a number', async () => {
  assert.deepEqual(await readLines('primark-basket.html', { total: 17, items: 2 }), [
    { name: '0-18mths | Embroidered Zip-Up Fleece', price: 10, qty: 1 },
    { name: '0-18mths | Christmas Cable Knit Jumper', price: 7, qty: 1 },
  ]);
});

test("a total the lines don't add up to still gives nothing", async () => {
  assert.equal(await readLines('boohoo-basket.html', { total: 40, items: 2 }), null);
  assert.equal(await readLines('selfridges-basket.html', { total: 17, items: 3 }), null);
});

// "Back to my basket": the card named a line on one page, and the ring finds it on another.
async function findEach(file, opts, extra = '') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`http://127.0.0.1:${port}/${file}`);
  for (const f of ['src/shared/reader.js', 'src/shared/ledger.js', 'src/content/lines.js']) await page.addScriptTag({ path: path.join(ROOT, f) });
  const out = await page.evaluate(([o, html]) => {
    const L = globalThis.TM.lines;
    const lines = L.read(document, o);
    if (html) document.body.insertAdjacentHTML('beforeend', html);
    return lines.map((l) => { const f = L.find(document, l.name); return [l.name, !!f && f.el === l.el]; });
  }, [opts, extra]);
  await page.close();
  return out;
}

test('the ring finds the named line again on every saved basket', async () => {
  for (const [file, total, items] of [['jd-basket.html', 27, 2], ['boohoo-basket.html', 7.99, 2], ['plt-basket.html', 10.29, 2],
    ['selfridges-basket.html', 17, 2], ['ms-basket.html', 17.5, 2], ['primark-basket.html', 17, 2]]) {
    for (const [name, same] of await findEach(file, { total, items })) assert.ok(same, `${file}: ${name}`);
  }
});

test('a "Recently viewed" tile of the same thing never gets the ring', async () => {
  // The same product under the basket, as a tile with a picture and a price but no Remove button.
  const tile = '<section><h2>Recently viewed</h2><div><a href="/p/1"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="120" height="120" alt="Chunky Gold Hair Cuff"></a><a href="/p/1">Chunky Gold Hair Cuff</a><span>£2.40</span></div><div><a href="/p/2"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="120" height="120" alt="x"></a><a href="/p/2">Something else</a><span>£9.00</span></div></section>';
  const res = await findEach('boohoo-basket.html', { total: 7.99, items: 2 }, tile);
  for (const [name, same] of res) assert.ok(same, name);
  // With the basket emptied, the tile alone gives nothing.
  const page = await browser.newPage();
  await page.setContent(`<main>${tile}</main>`);
  for (const f of ['src/shared/reader.js', 'src/shared/ledger.js', 'src/content/lines.js']) await page.addScriptTag({ path: path.join(ROOT, f) });
  assert.equal(await page.evaluate(() => globalThis.TM.lines.find(document, 'Chunky Gold Hair Cuff')), null);
  await page.close();
});
