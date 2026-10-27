// Loads the unpacked extension into Chromium and visits fixture shops. asos.com and boohoo.com are
// pointed at a local server, so nothing goes to the real shops.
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
// The shipped config: payments may be on (test or live links) or off.
const PAYMENTS = (() => { const g = {}; new Function('globalThis', fs.readFileSync(path.join(EXT, 'src/shared/config.js'), 'utf8'))(g); return !!g.TM.config.payments; })();
const pages = { '/checkout/fit': 'fit-checkout.html', '/checkout': 'checkout.html', '/dp/B0TEST': 'product.html', '/men': 'spa.html', '/basket': 'basket.html', '/checkout/confirmation': 'thanks.html' };

let server, port, context, worker, extId, noteKept;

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
    // Screenshots without the card's slide-in, so none is caught half drawn.
    ...(SHOTS ? { reducedMotion: 'reduce' } : {}),
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--host-resolver-rules=MAP *.asos.com 127.0.0.1, MAP *.boohoo.com 127.0.0.1',
      '--no-proxy-server',
      // The note page records from a fake microphone, with Chrome's question answered yes.
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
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

// The card is in a closed shadow root, so tests reach it the way DevTools does. The sign in the
// corner is found the same way, by its own attribute.
async function card(page, attr = 'data-till-morning') {
  const cdp = await context.newCDPSession(page);
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const find = (n) => {
    if (n.attributes && n.attributes.includes(attr)) return n;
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
    // A tall card scrolls, as it would for a person: bring the button to the middle, clear of the
    // buttons that stay at the bottom.
    const { object } = await cdp.send('DOM.resolveNode', { nodeId });
    await cdp.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: 'function () { this.scrollIntoView({ block: "center" }); }' });
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId });
    const [x1, y1, , , x3, y3] = model.content;
    await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
  };
  return { html: outerHTML, text, click, done: () => cdp.detach() };
}

async function waitForCard(page, ms = 6000, attr = 'data-till-morning') {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const c = await card(page, attr);
    if (c) return c;
    await page.waitForTimeout(250);
  }
  return null;
}
const sign = (page, ms) => waitForCard(page, ms, 'data-till-morning-sign');

test('the checkout card appears with the basket, the wait and the pay-later note', async () => {
  await setStorage({ settings: { nightLock: { on: false } }, parked: [] });
  const page = await context.newPage();
  await page.goto(shop('www.asos.com', '/checkout'));
  const c = await waitForCard(page);
  assert.ok(c, 'card did not appear');
  assert.match(c.text, /You're at checkout/);
  assert.match(c.text, /Is £86\.50 worth 7 h 13 min of your work\? 2 items · A whole working day at £12 an hour/, 'the price in hours of work, as a question');
  assert.match(c.text, /It waits/);
  assert.match(c.text, /£87: 9 h/);
  assert.match(c.text, /If you pay with Klarna, the whole £86\.50 still counts as spent now\./);
  assert.match(c.text, /Park it till \d\d:\d\d/, 'the button says when it comes back');
  assert.doesNotMatch(c.text, /From your own log/, 'nothing in the log yet: no facts box');
  assert.match(c.text, /Nothing is sent anywhere/);
  assert.match(c.html, /class="mascot mood-calm"/, 'the mascot is on the card');
  // A big shop: the shop check says it's a known shop, with its shield.
  assert.match(c.text, /Shop check Official site The real asos\.com This is the real asos\.com, one of the 30 big UK shops/);
  assert.match(c.html, /class="shield ok"/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'checkout-card.png') });

  await c.click('[data-act="park"]');
  await page.waitForTimeout(500);
  const after = await card(page);
  assert.match(after.text, /Parked\. Sleep on it\./);
  assert.match(after.text, /Close the shop Stay on this page/, 'parking offers to close the shop');
  assert.match(after.html, /class="mascot mood-sleepy"/, 'the mascot goes to sleep');
  // The app's fonts reach the page as data, under names no shop uses.
  assert.ok(await page.evaluate(() => [...document.fonts].some((f) => /TM Fredoka/.test(f.family) && f.status === 'loaded')), 'the card has the app font');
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

  // "Stay on this page": the card steps aside to the sign in the corner.
  await (await card(page)).click('[data-act="close"]');
  await page.waitForTimeout(300);
  assert.equal(await card(page), null);
  const s = await sign(page, 2000);
  assert.match(s.text, /Till Morning Official site/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'sign.png') });
  await s.done();

  // Parked is a decision: the same checkout again in this tab shows only the sign, and the sign
  // brings the card back.
  await page.reload();
  const again = await sign(page);
  assert.ok(again, 'the sign is there after a refresh');
  assert.equal(await card(page), null, 'the card does not nag twice');
  await again.click('button');
  const back = await waitForCard(page);
  assert.match(back.text, /You're at checkout/);
  await back.done(); await again.done();
  await page.close();
});

test('closing the card without deciding: a refresh brings it back', async () => {
  await setStorage({ settings: { nightLock: { on: false } } });
  const page = await context.newPage();
  await page.goto(shop('www.asos.com', '/checkout'));
  const c = await waitForCard(page);
  assert.match(c.text, /You're at checkout/);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  assert.equal(await card(page), null);
  assert.ok(await sign(page, 2000), 'the sign stays when the card is closed');
  await page.reload();
  const back = await waitForCard(page);
  assert.ok(back, 'the card is back after a refresh');
  assert.match(back.text, /You're at checkout/);
  await back.done(); await c.done();
  await page.close();
});

test('a note from calm you: record it on the note page, play it on the checkout card', async () => {
  await setStorage({ settings: { nightLock: { on: false } } });
  const notePage = await context.newPage();
  await notePage.goto(`chrome-extension://${extId}/src/pages/note.html`);
  assert.equal(await notePage.getAttribute('.navtabs a[aria-current="page"]', 'href'), 'note.html');
  // Step 1: words. An idea shows big above the record button; your own words replace it.
  await notePage.click('.idea >> nth=0');
  assert.match(await notePage.textContent('#say'), /Say“Stay strong\. You don’t need this tonight\.”/);
  await notePage.fill('#own', 'The holiday fund comes first.');
  assert.equal(await notePage.$$eval('.idea[aria-checked="true"]', (x) => x.length), 0);
  assert.match(await notePage.textContent('#say'), /The holiday fund comes first\./);
  await notePage.click('#rec');
  await notePage.waitForFunction(() => /Recording… \d+ s left/.test(document.getElementById('state').textContent));
  await notePage.waitForTimeout(2300);
  await notePage.click('#rec');
  await notePage.waitForSelector('#player:not([hidden])');
  assert.match(await notePage.textContent('#state'), /Recorded\. Tap to record again\./);
  assert.match(await notePage.textContent('#ptext'), /The holiday fund comes first\./);
  if (SHOTS) await notePage.screenshot({ path: path.join(SHOTS, 'note-page.png'), fullPage: true });
  await notePage.click('#save');
  await notePage.waitForFunction(() => /Saved/.test(document.getElementById('saved').textContent));
  const note = await storage('note');
  assert.ok(note.data.length > 1000, 'the recording is kept');
  assert.ok(note.secs >= 2 && note.secs <= 4, `${note.secs} seconds`);
  assert.equal(note.text, 'The holiday fund comes first.');
  await notePage.close();

  const page = await context.newPage();
  await page.goto(shop('www.asos.com', '/checkout'));
  const c = await waitForCard(page);
  assert.match(c.text, /Your note from calm you “The holiday fund comes first\.”/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'voice-card.png') });
  await c.click('[data-act="voice"]');
  let playing = false;
  for (let i = 0; i < 20 && !playing; i++) {
    await page.waitForTimeout(150);
    const k = await card(page);
    playing = /class="voice playing"/.test(k.html);
    await k.done();
  }
  assert.ok(playing, 'the note plays on the shop page');
  await c.done();
  await page.close();
  noteKept = await storage('note'); // played again in the waiting room once the basket is ready
  await worker.evaluate(() => chrome.storage.local.remove('note'));
});

test('the waiting room and the toolbar pop-up show the parked basket', async () => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await popup.waitForSelector('.ticket');
  assert.match(await popup.textContent('#list'), /asos\.com · £86\.50/);
  assert.match(await popup.textContent('#count'), /1 waiting/);

  // The waiting room: a countdown, why it waits, and "Let it go now"; the Waiting tab counts it.
  const room = await context.newPage();
  await room.goto(`chrome-extension://${extId}/src/pages/waiting.html`);
  await room.waitForSelector('.wt');
  assert.match(await room.textContent('.wt'), /asos\.com.*£86\.50.*\d+ h( \d+ min)?\s*to go/s);
  assert.match(await room.textContent('.wt-why'), /£87: 9 h/);
  assert.ok(await room.$('.wt button[data-act="letGo"]'), 'it can be let go before it is ready');
  assert.equal(await room.$('.wt button[data-act="open"]'), null, 'it opens only once it is ready');
  assert.match(await room.textContent('#sum'), /1\s*basket waiting · £86\.50 on hold/);
  await room.waitForFunction(() => document.getElementById('navcount').textContent === '1');
  if (SHOTS) await room.screenshot({ path: path.join(SHOTS, 'waiting-room-countdown.png'), fullPage: true });
  await room.close();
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

  await setStorage({ note: noteKept });
  const room = await context.newPage();
  await room.goto(`chrome-extension://${extId}/src/pages/waiting.html#${p.id}`);
  await room.waitForSelector('button[data-act="letGo"]');
  assert.ok(await room.$(`#t-${p.id}.focus`), 'the basket from the notification is highlighted');
  // Your note plays here too, before you decide.
  assert.match(await room.textContent('.wt-voice'), /Before you decide, hear your note\s*“The holiday fund comes first\.”/);
  await room.click('.wt-voice');
  await room.waitForSelector('.wt-voice.playing');
  if (SHOTS) await room.screenshot({ path: path.join(SHOTS, 'waiting-room.png') });
  await room.click('.wt-voice');
  await room.waitForSelector('.wt-voice:not(.playing)');
  await worker.evaluate(() => chrome.storage.local.remove('note'));
  await room.click('button[data-act="letGo"]');
  await room.waitForSelector('#done .ticket.done');
  assert.match(await room.textContent('#done'), /Slept\s*on it/);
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
  assert.match(c.text, /From your own log 🌙 You let go the last basket you parked here once you’d slept on it/, 'the basket let go earlier is remembered');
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

  // From the sign, the card comes back as it was; "Close the shop" closes the tab.
  const s = await sign(page, 2000);
  await s.click('button');
  const back = await waitForCard(page);
  assert.match(back.text, /It's late\./);
  const closed = page.waitForEvent('close', { timeout: 5000 });
  await back.click('[data-act="shut"]');
  await closed;
  assert.ok(page.isClosed(), '"Close the shop" closes the tab');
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
  assert.match(c.text, /Is £24(\.\d\d)? worth .* of your work\? 1 item ·/);
  await c.done();
  await page.close();
});

// ---- Spending -----------------------------------------------------------------------------------

test('over budget: the card says by how much, parks first, and lets you through after a minute', { timeout: 120000 }, async () => {
  await setStorage({
    settings: { nightLock: { on: false }, budget: { monthly: 150, perOrder: null, payday: 28 } },
    orders: [{ id: 'seed', host: 'next.co.uk', total: 120, at: Date.now() - 3600e3, status: 'counted', source: 'manual', plan: null }],
    moments: [],
  });
  const page = await context.newPage();
  await page.goto(shop('uk.boohoo.com', '/basket'));
  const c = await waitForCard(page);
  assert.ok(c, 'card did not appear');
  assert.match(c.text, /Till Morning · boohoo\.com/);
  assert.match(c.text, /This basket is £5 over your budget/);
  assert.match(c.text, /This basket £35\.00/);
  assert.match(c.text, /Budget left £30\.00/);
  assert.match(c.text, /£120 of £150 spent £5 over/);
  assert.match(c.text, /Park it till \d\d:\d\d[^B]* Back to my basket Yes, I'm sure \(60-second wait\)/);
  assert.match(c.text, /It only counts once the order goes through/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'over-budget.png') });

  await c.click('[data-act="sure"]');
  await page.waitForTimeout(61500);
  const after = await card(page);
  assert.match(after.text, /Carry on to checkout/);
  await after.click('[data-act="through"]');
  await page.waitForTimeout(300);
  assert.equal(await card(page), null);
  const moments = await storage('moments');
  assert.equal(moments.length, 1);
  assert.equal(moments[0].outcome, 'sure');
  assert.equal((await storage('orders')).length, 1, 'checkout alone does not count');
  await after.done(); await c.done();
  await page.close();
});

test('the thank-you page counts the order once, Klarna in full, with what is still to pay', async () => {
  const page = await context.newPage();
  await page.goto(shop('www.asos.com', '/checkout/confirmation'));
  const c = await waitForCard(page);
  assert.ok(c, 'counted card did not appear');
  assert.match(c.text, /✓ £86\.50 counted for \w+/);
  assert.match(c.text, /budget £206\.50 of £150/);
  assert.match(c.text, /£56\.50 over/);
  assert.match(c.text, /Paid with Klarna \. The whole £86\.50 counts now\./);
  assert.match(c.text, /£28\.84 today £28\.83 \w{3} \d+ \w{3} £28\.83/);
  assert.match(c.text, /Still to pay later: £57\.66 across 1 plan/);
  assert.match(c.text, /I paid in full, not with Klarna/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'counted.png') });
  await c.done();

  await page.reload();
  await page.waitForTimeout(2500);
  assert.equal(await card(page), null, 'no second card after a reload');
  const orders = await storage('orders');
  assert.equal(orders.length, 2);
  assert.doesNotMatch(JSON.stringify(orders), /10045678/, 'the order number itself is not kept');
  await page.close();
});

test('the report adds it up, and "Sent it back" takes an order off the limit', async () => {
  const room = await context.newPage();
  await room.goto(`chrome-extension://${extId}/src/pages/report.html`);
  await room.waitForSelector('.order');
  assert.equal(await room.textContent('#total'), '£206.50');
  assert.match(await room.textContent('#left'), /£56\.50 over · resets on payday/);
  assert.match(await room.textContent('#types'), /Fashion£206\.50/);
  assert.match(await room.textContent('#facts'), /Over budget at checkout1 time · parked 0, went ahead 1/);
  assert.match(await room.textContent('#facts'), /Still to pay later£57\.66 · 1 plan/);
  assert.match(await room.textContent('#facts'), /Next pay-later payment£28\.83 on \w{3} \d+ \w{3}/);
  assert.match(await room.textContent('#shoplist'), /next\.co\.uk\s*1 order\s*£120\.00\s*A?\s*asos\.com\s*1 order\s*£86\.50/);
  assert.equal(await room.isVisible('#pace'), false, 'over budget: no per-day line');
  if (SHOTS) {
    await room.setViewportSize({ width: 760, height: 1250 });
    await room.screenshot({ path: path.join(SHOTS, 'report.png'), fullPage: true });
  }
  const asos = (await storage('orders')).find((o) => o.host === 'asos.com');
  await room.click(`button[data-act="returned"][data-id="${asos.id}"]`);
  await room.waitForSelector('.order.back');
  assert.equal(await room.textContent('#total'), '£120.00');
  assert.match(await room.textContent('#facts'), /Sent back1 order · £86\.50/);
  assert.match(await room.textContent('#pace'), /About £[\d.]+ a day for \d+ days|£[\d.]+ left for today/);

  // The week/month switch works (the tabs at the top used to catch its clicks).
  await room.click('.seg button[data-range="week"]');
  await room.waitForFunction(() => document.getElementById('title').textContent === 'This week');
  assert.equal(await room.getAttribute('.seg button[data-range="week"]', 'aria-selected'), 'true');
  assert.match(await room.textContent('#of'), /\d+ \w+ to \d+ \w+/);
  await room.click('.seg button[data-range="month"]');
  await room.waitForFunction(() => /spending$/.test(document.getElementById('title').textContent));

  // Budget edits save straight away.
  await room.fill('#budgetform input[name="monthly"]', '300');
  await room.press('#budgetform input[name="monthly"]', 'Tab');
  await room.waitForFunction(() => document.getElementById('saved').textContent === 'Saved.');
  assert.equal((await storage('settings')).budget.monthly, 300);
  await room.close();

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await popup.waitForFunction(() => document.getElementById('mspent').textContent === '£120');
  assert.match(await popup.textContent('#mof'), /of £300/);
  assert.match(await popup.textContent('#mleft'), /£180 left/);
  if (SHOTS) {
    await popup.setViewportSize({ width: 360, height: 600 });
    await popup.screenshot({ path: path.join(SHOTS, 'popup.png') });
  }
  await popup.close();
});

test('installing opens the welcome page, and the free week starts with no card', async () => {
  const isWelcome = (p) => p.url().endsWith('/src/pages/welcome.html');
  const welcome = context.pages().find(isWelcome) || (await context.waitForEvent('page', { predicate: isWelcome, timeout: 10000 }));
  await welcome.waitForLoadState();
  assert.match(await welcome.textContent('h1'), /Till Morning checks your checkout/);
  // Every page is a tab away.
  assert.deepEqual(await welcome.$$eval('.navtabs .tx', (a) => a.map((x) => x.textContent.trim())), ['Home', 'Waiting', 'Spending', 'Your note', 'Plan']);
  assert.equal(await welcome.getAttribute('.navtabs a[aria-current="page"]', 'href'), 'welcome.html');
  // "✓ On." has one tick (the style sheet used to add a second).
  assert.equal(await welcome.evaluate(() => { const p = document.getElementById('allstatus'); p.className = 'status ok'; return getComputedStyle(p, '::before').content; }), 'none');
  assert.match(await welcome.textContent('main'), /No card, so there's nothing to cancel\. After that, the pause, budget and spending report are £3\.99 a month or £24\.99 a year\./);
  const rec = await storage('plan');
  assert.ok(rec.trialStart > Date.now() - 10 * 60000, 'the free week started at install');
  assert.match(rec.userId, /^[0-9a-f-]{36}$/);
  const alarms = await worker.evaluate(() => chrome.alarms.getAll().then((a) => a.map((x) => x.name).sort()));
  assert.deepEqual(alarms.filter((n) => n.startsWith('plan:')), [...(PAYMENTS ? ['plan:daily'] : []), 'plan:trial-end', 'plan:trial-remind']);

  // The set-up form saves as you go.
  await setStorage({ settings: {} });
  await welcome.reload();
  await welcome.fill('#setup input[name="monthly"]', '250');
  await welcome.press('#setup input[name="monthly"]', 'Tab');
  await welcome.waitForFunction(() => document.getElementById('saved').textContent === 'Saved.');
  assert.equal((await storage('settings')).budget.monthly, 250);
  // Your night: parked baskets come back when it ends (07:00 unless you change it).
  assert.equal(await welcome.inputValue('#nfrom'), '23');
  assert.equal(await welcome.inputValue('#nto'), '7');
  await welcome.selectOption('#nto', '6');
  await welcome.waitForFunction(() => document.getElementById('saved').textContent === 'Saved. Your night is 23:00 to 06:00.');
  assert.deepEqual({ ...(await storage('settings')).nightLock }, { on: true, from: 23, to: 6 });
  const w = await worker.evaluate(() => answerWait({ price: 15 }));
  assert.equal(w.nightEnds, '06:00');
  if (SHOTS) await welcome.screenshot({ path: path.join(SHOTS, 'welcome.png'), fullPage: true });
  await welcome.close();
  await setStorage({ settings: { nightLock: { on: false } } });
});

test('the plan page and pop-up show the free week, and the buy button matches whether payments are on', async () => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await popup.waitForFunction(() => !document.getElementById('planline').hidden);
  assert.match(await popup.textContent('#planline'), /Free week, day 1 of 7\. See plans/);
  await popup.close();

  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/src/pages/plan.html`);
  await page.waitForFunction(() => document.getElementById('now').textContent.startsWith('Free week'));
  assert.match(await page.textContent('#nowmore'), /No card was taken, so nothing will be charged\./);
  assert.equal(await page.textContent('#py'), '£24.99 a year');
  assert.equal(await page.textContent('#pm'), '£3.99 a month');
  assert.equal(await page.isDisabled('#buy'), !PAYMENTS);
  if (PAYMENTS) assert.match(await page.textContent('#buy'), /^Continue with /);
  else assert.equal(await page.textContent('#buy'), 'Payments open soon');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'plan.png'), fullPage: true });
  await page.close();

  const privacy = await context.newPage();
  await privacy.goto(`chrome-extension://${extId}/src/pages/privacy.html`);
  assert.equal(await privacy.isVisible('#wipe'), true);
  assert.match(await privacy.textContent('main'), /Only the domain is sent/);
  if (SHOTS) await privacy.screenshot({ path: path.join(SHOTS, 'privacy.png'), fullPage: true });
  await privacy.close();
});

test('after the free week, the big shops show no pause card and orders are not counted; the log is kept', async () => {
  const before = await storage('plan');
  const orders = (await storage('orders')) || [];
  await setStorage({ plan: { ...before, trialStart: Date.now() - 8 * 86400000 } });
  try {
    const page = await context.newPage();
    await page.goto(shop('www.asos.com', '/checkout'));
    await page.waitForTimeout(3500);
    assert.equal(await card(page), null, 'no card on a big shop');
    await page.goto(shop('www.asos.com', '/checkout/confirmation'));
    await page.waitForTimeout(3500);
    assert.equal(await card(page), null, 'no counted card');
    assert.equal(((await storage('orders')) || []).length, orders.length);
    await page.close();

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
    await popup.waitForFunction(() => !document.getElementById('planline').hidden);
    assert.match(await popup.textContent('#planline'), /The pause is off\. The scam check is still on\./);
    await popup.close();

    const plan = await context.newPage();
    await plan.goto(`chrome-extension://${extId}/src/pages/plan.html`);
    await plan.waitForFunction(() => document.getElementById('now').textContent === 'Your free week has ended');
    assert.match(await plan.textContent('#nowmore'), /Your log and settings are kept\. The scam check is still on, free\./);
    await plan.close();
  } finally {
    await setStorage({ plan: before });
  }
});

test('over budget by a little: "Take one out to fit" names the one thing and rings it in the basket', async () => {
  await setStorage({
    settings: { nightLock: { on: false }, budget: { monthly: 150, perOrder: null, payday: 28 } },
    orders: [{ id: 'seed-fit', host: 'next.co.uk', total: 100, at: Date.now() - 3600e3, status: 'counted', source: 'manual', plan: null }],
    moments: [],
  });
  const page = await context.newPage();
  await page.goto(shop('www.asos.com', '/checkout/fit'));
  const c = await waitForCard(page);
  assert.ok(c, 'card did not appear');
  assert.match(c.text, /This basket is £4\.99 over your budget/);
  assert.match(c.text, /Take one out to fit/);
  assert.match(c.text, /Without Ribbed vest in white \(£12\.00\), this basket fits your budget, with £7\.01 to spare\./);
  assert.match(c.text, /You take it out yourself\./);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'take-one-out.png') });

  await c.click('[data-act="fit"]');
  await page.waitForTimeout(800);
  assert.equal(await card(page), null, 'the card steps aside');
  const ring = await page.evaluate(() => {
    const host = document.querySelector('[data-till-morning-fit]');
    return { there: !!host, items: document.querySelectorAll('.items .item').length };
  });
  assert.equal(ring.there, true, 'the line is ringed');
  assert.equal(ring.items, 3, 'the basket is not changed');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'take-one-out-ring.png') });
  const moments = await storage('moments');
  assert.equal(moments.length, 1);
  assert.equal(moments[0].outcome, 'fit');
  await c.done();
  await page.close();
});

test('no-buy month: start it on the report page; a paused shop gets the no-buy card and can wait till it ends', async () => {
  await setStorage({ settings: { nightLock: { on: false } }, parked: [], moments: [] });
  const room = await context.newPage();
  await room.goto(`chrome-extension://${extId}/src/pages/report.html#nobuy`);
  await room.waitForSelector('#nbform:not([hidden])');
  await room.selectOption('#nbform select[name="start"]', 'today');
  await room.click('#nbform button[type="submit"]');
  await room.waitForSelector('#nbon:not([hidden])');
  assert.match(await room.textContent('#nbday'), /day 1 of (28|29|30|31)/);
  assert.match(await room.textContent('#nbmore'), /Fashion, Beauty and chemist, Home and tech, Marketplace, Takeaway are paused until/);
  if (SHOTS) {
    await room.setViewportSize({ width: 760, height: 1100 });
    await room.evaluate(() => document.getElementById('nobuy').scrollIntoView());
    await room.screenshot({ path: path.join(SHOTS, 'nobuy-report.png') });
  }
  const nb = (await storage('settings')).noBuy;
  assert.deepEqual(nb.types, ['Fashion', 'Beauty and chemist', 'Home and tech', 'Marketplace', 'Takeaway']);

  const page = await context.newPage();
  await page.goto(shop('www.asos.com', '/checkout'));
  const c = await waitForCard(page);
  assert.ok(c, 'card did not appear');
  assert.match(c.text, /Fashion is paused until/);
  assert.match(c.text, /This basket is £86\.50\./);
  assert.match(c.text, /Save it for .+ Close the shop It's essential \(60-second wait\)/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'nobuy-card.png') });
  await c.click('[data-act="later"]');
  await page.waitForTimeout(500);
  const after = await card(page);
  assert.match(after.text, /Saved for/);
  assert.match(after.text, /Close the shop Stay on this page/);
  const [p] = await storage('parked');
  assert.equal(p.reason, 'nobuy');
  const nightEnds = (await storage('settings')).nightLock?.to ?? 7;
  assert.equal(new Date(p.readyAt).getHours(), nightEnds, 'it comes back when your night ends');
  assert.equal(new Date(p.readyAt).toDateString(), new Date(new Date(nb.to).getTime() + nightEnds * 3600e3).toDateString());
  assert.equal((await storage('moments'))[0].outcome, 'saved');
  await after.done(); await c.done();
  await page.close();

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await popup.waitForFunction(() => !document.getElementById('nobuyline').hidden);
  assert.match(await popup.textContent('#nobuyline'), /day 1 of \d+: Fashion, Beauty and chemist, Home and tech, Marketplace, Takeaway paused/);
  await popup.close();

  await room.click('#nbend');
  await room.waitForSelector('#nbform:not([hidden])');
  assert.equal((await storage('settings')).noBuy, null);
  await room.close();
});
