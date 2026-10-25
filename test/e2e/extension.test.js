// Loads the unpacked extension into Chromium and visits fixture shops. asos.com is pointed at a
// local server, so nothing goes to the real shop.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const EXT = path.join(__dirname, '..', '..');
const FIX = path.join(__dirname, '..', 'fixtures');
const SHOTS = process.env.TM_SHOTS || '';
const pages = { '/checkout': 'checkout.html', '/dp/B0TEST': 'product.html', '/men': 'spa.html' };

let server, port, context, worker, extId;

test.before(async () => {
  server = http.createServer((req, res) => {
    const file = pages[new URL(req.url, 'http://x').pathname];
    if (!file) { res.writeHead(404); return res.end('not here'); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(FIX, file)));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tm-')), {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--host-resolver-rules=MAP *.asos.com 127.0.0.1',
      '--no-proxy-server',
    ],
  });
  worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  extId = new URL(worker.url()).host;
});

test.after(async () => {
  await context?.close();
  server?.close();
});

const shop = (host, p) => `http://${host}:${port}${p}`;
const storage = (key) => worker.evaluate((k) => chrome.storage.local.get(k).then((r) => r[k]), key);
const setStorage = (items) => worker.evaluate((i) => chrome.storage.local.set(i), items);

// The card is in a closed shadow root, so tests reach it the way DevTools does.
async function card(page) {
  const cdp = await context.newCDPSession(page);
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const find = (n) => {
    if (n.attributes && n.attributes.includes('data-till-morning')) return n;
    for (const c of [...(n.children || []), ...(n.shadowRoots || []), ...(n.contentDocument ? [n.contentDocument] : [])]) {
      const f = find(c);
      if (f) return f;
    }
    return null;
  };
  const host = find(root);
  if (!host) { await cdp.detach(); return null; }
  const shadow = host.shadowRoots[0];
  const { outerHTML } = await cdp.send('DOM.getOuterHTML', { backendNodeId: host.backendNodeId, includeShadowDOM: true });
  const text = outerHTML.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const click = async (selector) => {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: shadow.nodeId, selector });
    assert.ok(nodeId, `no ${selector} on the card`);
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId });
    const [x1, y1, , , x3, y3] = model.content;
    await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
  };
  return { html: outerHTML, text, click, done: () => cdp.detach() };
}

async function waitForCard(page, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const c = await card(page);
    if (c) return c;
    await page.waitForTimeout(250);
  }
  return null;
}

test('the checkout card appears with the basket, the wait and the pay-later note', async () => {
  await setStorage({ settings: { nightLock: { on: false } }, parked: [] });
  const page = await context.newPage();
  await page.goto(shop('www.asos.com', '/checkout'));
  const c = await waitForCard(page);
  assert.ok(c, 'card did not appear');
  assert.match(c.text, /You're at checkout/);
  assert.match(c.text, /2 items, £86\.50\. That's about 7 h 13 min of your work\./);
  assert.match(c.text, /It waits/);
  assert.match(c.text, /£87: 9 h/);
  assert.match(c.text, /Klarna still counts: the whole £86\.50 is spent now\./);
  assert.match(c.text, /Park the basket till morning/);
  assert.match(c.text, /Nothing is sent anywhere/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'checkout-card.png') });

  await c.click('[data-act="park"]');
  await page.waitForTimeout(500);
  const after = await card(page);
  assert.match(after.text, /Parked\. Sleep on it\./);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'parked.png') });

  const parked = await storage('parked');
  assert.equal(parked.length, 1);
  assert.equal(parked[0].host, 'asos.com');
  assert.equal(parked[0].total, 86.5);
  assert.equal(parked[0].status, 'waiting');
  const alarms = await worker.evaluate(() => chrome.alarms.getAll());
  assert.ok(alarms.some((a) => a.name === `park:${parked[0].id}` && Math.abs(a.scheduledTime - parked[0].readyAt) < 1000));
  await after.done();
  await c.done();

  // Same checkout page again in this tab: the card doesn't nag twice.
  await page.reload();
  await page.waitForTimeout(2500);
  assert.equal(await card(page), null);
  await page.close();
});

test('the waiting room and the toolbar pop-up show the parked basket', async () => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await popup.waitForSelector('.ticket');
  assert.match(await popup.textContent('#list'), /asos\.com · £86\.50/);
  assert.match(await popup.textContent('#count'), /1 waiting/);
  if (SHOTS) {
    await popup.setViewportSize({ width: 360, height: 480 });
    await popup.screenshot({ path: path.join(SHOTS, 'popup.png') });
  }
  await popup.close();
});

test('when the basket is ready, a notification and the waiting room offer Open or Let it go', async () => {
  const [p] = await storage('parked');
  await worker.evaluate((id) => ready(id), p.id);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await storage('parked'))[0].status, 'ready');
  const notes = await worker.evaluate(() => chrome.notifications.getAll());
  assert.ok(notes[`tm:${p.id}`], 'no notification');

  const room = await context.newPage();
  await room.goto(`chrome-extension://${extId}/src/pages/waiting.html#${p.id}`);
  await room.waitForSelector('button[data-act="letGo"]');
  assert.ok(await room.$(`#t-${p.id}.focus`), 'the basket from the notification is highlighted');
  if (SHOTS) await room.screenshot({ path: path.join(SHOTS, 'waiting-room.png') });
  await room.click('button[data-act="letGo"]');
  await room.waitForSelector('.ticket.done');
  assert.match(await room.textContent('#list'), /Slept\s*on it/);
  assert.equal((await storage('parked'))[0].status, 'let-go');
  await room.close();
});

test('at night the card only offers Park, Close, or a slow "It\'s urgent"', async () => {
  const h = new Date().getHours();
  await setStorage({ settings: { nightLock: { on: true, from: h, to: (h + 1) % 24 } } });
  const page = await context.newPage();
  await page.goto(shop('www.asos.com', '/checkout'));
  const c = await waitForCard(page);
  assert.ok(c);
  assert.match(c.text, /It's late\. This can wait till morning\./);
  assert.doesNotMatch(c.text, /Remind me in 1 hour|I planned this/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'night.png') });
  await c.click('[data-act="urgent"]');
  await page.waitForTimeout(1200);
  const after = await card(page);
  assert.match(after.text, /Take a minute: 5\d s/);
  assert.match(after.html, /disabled/);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.equal(await card(page), null, 'Escape should close the card');
  await after.done(); await c.done();
  await page.close();
});

test('a product page with "Buy now" gets no card', async () => {
  await setStorage({ settings: { nightLock: { on: false } } });
  const page = await context.newPage();
  await page.goto(shop('www.asos.com', '/dp/B0TEST')); // amazon.co.uk is HTTPS-only in Chrome
  await page.waitForTimeout(3000);
  assert.equal(await card(page), null);
  await page.close();
});

test('single-page shops: the card appears when the checkout loads late', async () => {
  const page = await context.newPage();
  await page.goto(shop('www.asos.com', '/men'));
  await page.waitForTimeout(1500);
  assert.equal(await card(page), null);
  await page.click('#go');
  const c = await waitForCard(page, 8000);
  assert.ok(c, 'card did not appear after the SPA checkout loaded');
  assert.match(c.text, /1 item, £24\./);
  await c.done();
  await page.close();
});
