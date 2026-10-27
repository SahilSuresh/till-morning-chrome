// The shop check in a real Chromium: a fake shop and a real-looking shop on addresses outside the
// 30 big shops, with "check every shop's checkout" switched on, and a stand-in registry over HTTPS.
// Nothing here reaches the internet.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const FIX = path.join(__dirname, '..', 'fixtures');
const SHOTS = process.env.TM_SHOTS || '';
const DAY = 86400000;

const SHOPS = {
  'trainer-outlet-uk.com': { dir: 'fakeshop', registered: Date.now() - 9 * DAY, registrar: 'Example Registrar, LLC' },
  'oakandpine-home.co.uk': { dir: 'realshop', registered: Date.parse('2015-03-02T10:00:00Z'), registrar: 'Example Registrar Ltd' },
};
const PAGES = {
  '/': 'home.html', '/products/nike-air-max-90': 'product.html', '/products/nike-dunk-low': 'product.html', '/products/nike-air-force-1': 'product.html',
  '/products/oak-chopping-board': 'product.html', '/products/linen-tea-towel': 'product.html',
  '/checkouts/c1': 'checkout.html', '/pages/contact': 'contact.html', '/pages/about-us': 'about.html', '/pages/about': 'about.html',
  '/policies/shipping-policy': 'shipping.html', '/policies/refund-policy': 'refund.html', '/policies/terms-of-service': 'terms.html',
};

function testCert() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-cert-'));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=registry.test'], { stdio: 'ignore' });
  const pair = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  fs.rmSync(dir, { recursive: true, force: true });
  return pair;
}

let shopServer, registry, port, context, worker, extId;
const shopLog = [];
const registryLog = [];
let slow = 0;

// A copy of the extension with "check every shop" already allowed (Chrome asks for that in a
// dialog the test can't click).
function extensionCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-ext-'));
  for (const f of ['manifest.json', 'icons', 'src']) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  m.host_permissions = [...m.host_permissions, ...m.optional_host_permissions];
  delete m.optional_host_permissions;
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  return dir;
}

test.before(async () => {
  shopServer = http.createServer((req, res) => {
    const host = String(req.headers.host || '').split(':')[0].replace(/^www\./, '');
    const shop = SHOPS[host];
    const url = new URL(req.url, 'http://x');
    shopLog.push({ host, path: url.pathname, cookie: req.headers.cookie || null });
    const file = shop && PAGES[url.pathname];
    if (url.pathname === '/assets/site.css') {
      res.writeHead(200, { 'content-type': 'text/css' });
      return res.end('.mega { display: none; } h1 { display: block; }');
    }
    const send = () => {
      if (!file || !fs.existsSync(path.join(FIX, shop.dir, file))) { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<h1>Not found</h1>'); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(FIX, shop.dir, file)));
    };
    slow && url.pathname !== '/checkouts/c1' ? setTimeout(send, slow) : send();
  });
  await new Promise((r) => shopServer.listen(0, '127.0.0.1', r));
  port = shopServer.address().port;

  // The registry stand-in: IANA's list, and one answer per shop. Its certificate is made fresh for
  // each run (Chromium is told to accept it), so no key is kept in the repo.
  registry = https.createServer(testCert(), (req, res) => {
    registryLog.push(`https://${req.headers.host}${req.url}`);
    const cors = { 'content-type': 'application/json', 'access-control-allow-origin': '*' };
    if (req.url === '/rdap/dns.json') {
      res.writeHead(200, cors);
      return res.end(JSON.stringify({ services: [[['com'], ['https://rdap.verisign.com/com/v1/']], [['uk'], ['https://rdap.nominet.uk/uk/']]] }));
    }
    const m = req.url.match(/\/domain\/([^/?]+)$/);
    const shop = m && SHOPS[decodeURIComponent(m[1])];
    if (!shop) { res.writeHead(404, cors); return res.end('{}'); }
    res.writeHead(200, cors);
    res.end(JSON.stringify({
      events: [{ eventAction: 'registration', eventDate: new Date(shop.registered).toISOString() }],
      entities: [{ roles: ['registrar'], vcardArray: ['vcard', [['fn', {}, 'text', shop.registrar]]] }],
    }));
  });
  await new Promise((r) => registry.listen(443, '127.0.0.1', r));

  const ext = extensionCopy();
  context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tm-')), {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 800 },
    // Screenshots without the card's slide-in, so none is caught half drawn.
    ...(SHOTS ? { reducedMotion: 'reduce' } : {}),
    ignoreHTTPSErrors: true,
    args: [
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      '--host-resolver-rules=MAP *.trainer-outlet-uk.com 127.0.0.1, MAP *.oakandpine-home.co.uk 127.0.0.1, MAP data.iana.org 127.0.0.1, MAP rdap.verisign.com 127.0.0.1, MAP rdap.nominet.uk 127.0.0.1',
      '--ignore-certificate-errors',
      '--no-proxy-server',
    ],
  });
  worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  extId = new URL(worker.url()).host;
  // The "every shop" scripts are registered when the extension starts.
  for (let i = 0; i < 40; i++) {
    const reg = await worker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
    if (reg.length) break;
    await new Promise((r) => setTimeout(r, 100));
  }
});

test.after(async () => {
  await context?.close();
  shopServer?.close();
  registry?.close();
});

const shop = (host, p) => `http://${host}:${port}${p}`;
const storage = (key) => worker.evaluate((k) => chrome.storage.local.get(k).then((r) => r[k]), key);

// The card is in a closed shadow root, so tests reach it the way DevTools does.
async function card(page) {
  const cdp = await context.newCDPSession(page);
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const find = (n) => {
    if (n.attributes && n.attributes.includes('data-till-morning')) return n;
    for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) {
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
  // The card's box, for a screenshot of just the card (the store images use it).
  const box = async (selector = '.card') => {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: shadow.nodeId, selector });
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId });
    const [x1, y1, , , x3, y3] = model.border;
    return { x: x1, y: y1, width: x3 - x1, height: y3 - y1 };
  };
  return { text, click, box, done: () => cdp.detach() };
}
async function cardMatching(page, re, ms = 10000) {
  const end = Date.now() + ms;
  let last = null;
  while (Date.now() < end) {
    const c = await card(page);
    if (c && re.test(c.text)) return c;
    if (c) { last = c.text; await c.done(); }
    await page.waitForTimeout(250);
  }
  assert.fail(`no card matching ${re}; last card: ${last}`);
}

test('a fake shop: the checkout card checks it, then warns before you pay', async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { nightLock: { on: false } } }));
  const page = await context.newPage();
  await page.goto(shop('www.trainer-outlet-uk.com', '/'));
  await page.evaluate(() => { document.cookie = 'session=abc123; path=/'; });
  shopLog.length = 0;
  await page.goto(shop('www.trainer-outlet-uk.com', '/checkouts/c1'));
  const c = await cardMatching(page, /Hold on\. This shop shows \d+ warning signs\./);
  assert.match(c.text, /Website registered 9 days ago/);
  assert.match(c.text, /Nike/);
  assert.match(c.text, /and \d+ more Leave this shop Show me how to check I trust this shop, carry on/);
  assert.match(c.text, /Warning signs, not proof\. Checked on this computer\./);
  if (SHOTS) {
    await page.screenshot({ path: path.join(SHOTS, 'scam-card.png') });
    await page.waitForTimeout(1000); // let the card's pop-in finish
    await page.screenshot({ path: path.join(SHOTS, 'scam-card-only.png'), clip: await c.box() });
  }

  // It read the shop's own pages (home, a product, policies), without your cookies...
  // (Chrome's own /favicon.ico request for the tab can land late, so it isn't counted.)
  const read = shopLog.filter((r) => r.path !== '/checkouts/c1' && r.path !== '/favicon.ico');
  assert.ok(read.some((r) => r.path === '/'));
  assert.ok(read.some((r) => r.path.startsWith('/products/')));
  assert.ok(read.some((r) => r.path.startsWith('/policies/') || r.path.startsWith('/pages/')));
  assert.ok(read.length <= 7, JSON.stringify(read.map((r) => r.path)));
  assert.ok(read.every((r) => r.cookie === null), 'fetched without cookies');
  // ...and told the registry only the domain.
  assert.deepEqual(registryLog.filter((u) => !u.endsWith('/rdap/dns.json')), ['https://rdap.verisign.com/com/v1/domain/trainer-outlet-uk.com']);

  // "Show me how to check" opens the steps with the shop filled in.
  const [howto] = await Promise.all([context.waitForEvent('page'), c.click('[data-act="howto"]')]);
  await howto.waitForLoadState();
  assert.match(await howto.textContent('h1'), /Check trainer-outlet-uk\.com yourself/);
  assert.match(await howto.textContent('#found'), /Website registered 9 days ago/);
  assert.ok((await howto.$$('#found li')).length > 4, 'every reason is listed on the steps page');
  if (SHOTS) await howto.screenshot({ path: path.join(SHOTS, 'how-to-check.png'), fullPage: true });
  await howto.close();

  // "I trust this shop" puts the checkout card back and stops warning about it.
  await c.click('[data-act="trust"]');
  const back = await cardMatching(page, /You're at checkout/);
  assert.doesNotMatch(back.text, /Hold on/);
  assert.deepEqual((await storage('settings')).trusted, ['trainer-outlet-uk.com']);
  await back.done(); await c.done();
  await page.close();
  await worker.evaluate(() => chrome.storage.local.get('settings').then(({ settings }) => chrome.storage.local.set({ settings: { ...settings, trusted: [] } })));
});

test('a real-looking UK shop: no warning, and the card says what it found', async () => {
  const page = await context.newPage();
  await page.goto(shop('www.oakandpine-home.co.uk', '/checkouts/c1'));
  const c = await cardMatching(page, /Passed all 6 checks No scam signs found 6\/6/);
  assert.match(c.text, /You're at checkout/);
  assert.match(c.text, /Checks look for warning signs\. They can’t promise a shop is honest\./);
  assert.match(c.text, /Only the shop's web address is looked up\./);
  // The six checks, each ticked off, and the site's age from the registry.
  assert.match(c.text, /✓ Address nothing found ✓ Site age nothing found ✓ Prices nothing found ✓ Pressure nothing found ✓ Who runs it nothing found ✓ Payment nothing found/);
  assert.match(c.text, /Site age: \d+ years\./);
  assert.doesNotMatch(c.text, /Nothing is sent anywhere/);
  if (SHOTS) await page.waitForTimeout(1000).then(() => page.screenshot({ path: path.join(SHOTS, 'real-shop-card.png') }));
  await c.done();
  await page.close();
});

test('closing the card before the check finishes: the warning still comes', async () => {
  await worker.evaluate(() => chrome.storage.local.remove('rdapCache'));
  slow = 2500;
  const page = await context.newPage();
  await page.goto(shop('www.trainer-outlet-uk.com', '/checkouts/c1'));
  const c = await cardMatching(page, /Checking this shop/);
  await page.keyboard.press('Escape');
  await c.done();
  const warn = await cardMatching(page, /Hold on\. This shop shows/, 15000);
  await warn.done();
  slow = 0;
  await page.close();
});

test('"Is this legit?" checks the page you are on', async () => {
  const page = await context.newPage();
  await page.goto(shop('www.trainer-outlet-uk.com', '/products/nike-air-max-90'));
  const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({ url: url + '*' }))[0].id, shop('www.trainer-outlet-uk.com', '/products/'));
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 360, height: 640 });
  await popup.goto(`chrome-extension://${extId}/src/popup/popup.html?tab=${tabId}`);
  await popup.click('#legit');
  await popup.waitForSelector('.verdict .scan.high', { timeout: 15000 });
  const v = await popup.textContent('#verdict');
  assert.match(v, /High risk/);
  assert.match(v, /trainer-outlet-uk\.com shows \d+ warning signs/);
  if (SHOTS) await popup.waitForTimeout(1000).then(() => popup.screenshot({ path: path.join(SHOTS, 'popup-legit.png') }));

  await page.goto(shop('www.oakandpine-home.co.uk', '/products/oak-chopping-board'));
  await popup.reload();
  await popup.click('#legit');
  await popup.waitForSelector('.verdict .scan.ok, .verdict .scan.look', { timeout: 15000 });
  assert.match(await popup.textContent('#verdict'), /Passed all \d checks/);
  await popup.close();
  await page.close();
});

test('after the free week, the shop check still runs on its own, free', async () => {
  const before = await storage('plan');
  await worker.evaluate((p) => chrome.storage.local.set({ plan: { ...p, trialStart: Date.now() - 8 * 86400000 } }), before);
  try {
    const page = await context.newPage();
    await page.goto(shop('www.trainer-outlet-uk.com', '/checkouts/c1'));
    const c = await cardMatching(page, /Hold on\. This shop shows \d+ warning signs\./);
    assert.doesNotMatch(c.text, /Park/);
    if (SHOTS) await page.waitForTimeout(1000).then(() => page.screenshot({ path: path.join(SHOTS, 'free-scam-card.png') }));
    await c.done();
    await page.close();

    const real = await context.newPage();
    await real.goto(shop('www.oakandpine-home.co.uk', '/checkouts/c1'));
    const r = await cardMatching(real, /Passed all 6 checks No scam signs found 6\/6/);
    assert.match(r.text, /The pause is off\. See plans/);
    assert.doesNotMatch(r.text, /You're at checkout|Park/);
    if (SHOTS) await real.waitForTimeout(1000).then(() => real.screenshot({ path: path.join(SHOTS, 'free-real-shop.png') }));
    await r.done();
    // A clean result goes away on its own after 10 seconds.
    await real.waitForTimeout(11000);
    assert.equal(await card(real), null);
    await real.close();
  } finally {
    await worker.evaluate((p) => chrome.storage.local.set({ plan: p }), before);
  }
});

test('fetched pages are read as laid out: hidden menus left out, no pictures or fonts loaded', async () => {
  const page = await context.newPage();
  await page.goto(shop('www.oakandpine-home.co.uk', '/checkouts/c1'));
  const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({ url: url + '*' }))[0].id, shop('www.oakandpine-home.co.uk', '/checkouts/'));
  shopLog.length = 0;
  const snap = await worker.evaluate(async (id) => {
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ['src/shared/reader.js', 'src/engine/scamcheck.js', 'src/content/snapshot.js'] });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: id }, func: () => globalThis.TM.snapshot.build() });
    return result;
  }, tabId);
  const home = snap.pages.find((p) => p.kind === 'home');
  assert.match(home.text, /Made in our Bath workshop/);
  assert.match(home.text, /Company No\. 09876543/);
  assert.doesNotMatch(home.text, /Hidden menu/, 'a menu the shop hides with CSS is left out');
  assert.ok(home.text.split('\n').some((l) => l.trim() === 'Handmade homeware'), 'blocks break onto their own lines');
  const paths = shopLog.map((r) => r.path);
  assert.ok(paths.includes('/assets/site.css'), 'the style sheet is used');
  assert.deepEqual(paths.filter((p) => /\.(png|jpe?g|woff2?)$/.test(p)), [], 'no pictures or fonts are loaded');
  // The off-screen frame is gone afterwards.
  assert.equal(await page.evaluate(() => document.querySelectorAll('iframe').length), 0);
  await page.close();
});
