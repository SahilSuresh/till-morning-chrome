// Chrome Web Store images: five 1280x800 screenshots (plus a spare), the 440x280 small promo tile
// and the 1400x560 marquee. Loads the extension into Chromium against the local test shops, sets up
// a believable month, takes each card as drawn, and puts it on a captioned background.
//
//   NODE_PATH=/opt/node-tools/node_modules node scripts/store-shots.js <out folder> [scam-card.png]
//
// The scam warning needs the shop-check test's stand-in registry, so it's taken from that test's
// screenshot (`TM_SHOTS=<folder> npm run test:browser`, file scam-card-only.png, or the whole-page
// scam-card.png, which gets cropped) and passed in.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const EXT = path.join(__dirname, '..');
const FIX = path.join(EXT, 'test', 'fixtures');
const OUT = path.resolve(process.argv[2] || 'store');
const SCAM = process.argv[3] || '';
const DAY = 86400000;
const pages = { '/checkout/fit': 'fit-checkout.html', '/checkout': 'checkout.html', '/checkout/confirmation': 'thanks.html' };

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = http.createServer((req, res) => {
    const file = pages[new URL(req.url, 'http://x').pathname];
    if (!file) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(FIX, file)));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const context = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(os.tmpdir(), 'tm-shots-')), {
    channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', deviceScaleFactor: 2,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP *.asos.com 127.0.0.1', '--no-proxy-server'],
  });
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const extId = new URL(worker.url()).host;
  const set = (items) => worker.evaluate((i) => chrome.storage.local.clear().then(() => chrome.storage.local.set(i)), items);
  const plan = await worker.evaluate(() => chrome.storage.local.get('plan').then((r) => r.plan));
  for (const p of context.pages()) await p.close();

  // The card is in a closed shadow root: find its box through CDP and take just that.
  async function cardShot(url, file, wait = 3000) {
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForTimeout(wait);
    const cdp = await context.newCDPSession(page);
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const find = (n) => {
      if (n.attributes && n.attributes.includes('data-till-morning')) return n;
      for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) { const f = find(c); if (f) return f; }
      return null;
    };
    const host = find(root);
    if (!host) throw new Error(`no card on ${url}`);
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: host.shadowRoots[0].nodeId, selector: '.card' });
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId });
    const [x1, y1, , , x3, y3] = model.border;
    await page.screenshot({ path: path.join(OUT, file), clip: { x: x1, y: y1, width: x3 - x1, height: y3 - y1 }, omitBackground: true });
    await cdp.detach();
    await page.close();
  }

  const shop = (p) => `http://www.asos.com:${port}${p}`;
  const now = Date.now();
  const month = { nightLock: { on: false }, budget: { monthly: 150, perOrder: null, payday: 28 } };

  // Over budget by a little, with "Take one out to fit".
  await set({ plan, settings: month, orders: [{ id: 'a', host: 'next.co.uk', total: 100, at: now - 2 * DAY, status: 'counted', source: 'manual', plan: null }] });
  await cardShot(shop('/checkout/fit'), 'card-fit.png');

  // Night lock.
  const h = new Date().getHours();
  await set({ plan, settings: { ...month, budget: { monthly: null, perOrder: null, payday: 28 }, nightLock: { on: true, from: h >= 8 ? h : 0, to: 7 } } });
  await cardShot(shop('/checkout'), 'card-night.png');

  // A Klarna order counted in full: £132 of £150 for the month.
  await set({ plan, settings: month, orders: [
    { id: 'b', host: 'deliveroo.co.uk', total: 24.8, at: now - 3 * DAY, status: 'counted', source: 'page', plan: null },
    { id: 'c', host: 'boots.com', total: 20.7, at: now - 5 * DAY, status: 'counted', source: 'manual', plan: null },
  ] });
  await cardShot(shop('/checkout/confirmation'), 'card-counted.png');

  // No-buy month.
  const d = new Date();
  const from = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const to = new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  await set({ plan, settings: { ...month, noBuy: { from, to, types: ['Fashion', 'Takeaway', 'Marketplace'], setAt: from + 9 * 3600e3 } } });
  await cardShot(shop('/checkout'), 'card-nobuy.png');

  // The spending report, from a month of orders.
  await set({
    plan,
    settings: month,
    orders: [
      { id: 'o1', host: 'asos.com', total: 86.5, at: now - 3600e3, status: 'counted', source: 'page', payLater: 'Klarna', plan: [{ amount: 28.84, due: now }, { amount: 28.83, due: now + 30 * DAY }, { amount: 28.83, due: now + 61 * DAY }] },
      { id: 'o2', host: 'deliveroo.co.uk', total: 24.8, at: now - 3 * DAY, status: 'counted', source: 'page', plan: null },
      { id: 'o3', host: 'boots.com', total: 20.7, at: now - 5 * DAY, status: 'counted', source: 'manual', plan: null },
      { id: 'o4', host: 'zara.com', total: 49.99, at: now - 8 * DAY, status: 'returned', returnedAt: now - 4 * DAY, source: 'page', plan: null },
    ],
    moments: [{ id: 'm1', host: 'boohoo.com', total: 35, by: 5, outcome: 'parked', at: now - 6 * DAY }, { id: 'm2', host: 'asos.com', total: 86.5, by: 2, outcome: 'fit', at: now - 3600e3 }],
    parked: [
      { id: 'p1', kind: 'park', host: 'boohoo.com', total: 35, parkedAt: now - 6 * DAY, readyAt: now - 5 * DAY, status: 'let-go' },
      { id: 'p2', kind: 'park', host: 'currys.co.uk', total: 349, parkedAt: now - 2 * DAY, readyAt: now - DAY, status: 'let-go' },
      { id: 'p3', kind: 'park', host: 'zara.com', total: 39.99, parkedAt: now - DAY, readyAt: now - 3600e3, status: 'opened' },
    ],
  });
  const report = await context.newPage();
  await report.setViewportSize({ width: 640, height: 900 });
  await report.goto(`chrome-extension://${extId}/src/pages/report.html`);
  await report.waitForSelector('.order');
  await report.screenshot({ path: path.join(OUT, 'page-report.png'), clip: { x: 0, y: 0, width: 640, height: 900 } });
  await report.close();

  // Put each one on its background.
  const img = (f) => `data:image/png;base64,${fs.readFileSync(f).toString('base64')}`;
  const icon = img(path.join(EXT, 'icons', 'icon-128.png'));
  let scam = null;
  if (SCAM && fs.existsSync(SCAM) && /-only\.png$/.test(SCAM)) {
    scam = SCAM;
  } else if (SCAM && fs.existsSync(SCAM)) {
    // Crop the warning card out of the test screenshot (it sits bottom right, 360 px wide).
    const p = await context.newPage();
    await p.setContent(`<img id="i" src="${img(SCAM)}">`);
    const box = await p.evaluate(() => new Promise((res) => {
      const i = document.getElementById('i');
      const go = () => {
        const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight;
        const g = c.getContext('2d'); g.drawImage(i, 0, 0);
        const { data } = g.getImageData(0, 0, c.width, c.height);
        let top = c.height, bottom = 0, left = c.width, right = 0;
        for (let y = 0; y < c.height; y++) for (let x = Math.floor(c.width * 0.6); x < c.width; x++) {
          const k = (y * c.width + x) * 4;
          // The warning card's own background (#1A1640).
          if (Math.abs(data[k] - 26) < 4 && Math.abs(data[k + 1] - 22) < 4 && Math.abs(data[k + 2] - 64) < 4) {
            top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x);
          }
        }
        res({ x: left - 2, y: top - 2, width: right - left + 5, height: bottom - top + 5, w: c.width });
      };
      if (i.complete) go(); else i.onload = go;
    }));
    await p.setViewportSize({ width: box.w, height: 800 });
    await p.setContent(`<style>body{margin:0}</style><img src="${img(SCAM)}">`);
    await p.screenshot({ path: path.join(OUT, 'card-scam.png'), clip: { x: box.x, y: box.y, width: box.width, height: box.height } });
    await p.close();
    scam = path.join(OUT, 'card-scam.png');
  }

  // The app's fonts and mascot, as on the cards.
  const font = (f) => `data:font/woff2;base64,${fs.readFileSync(path.join(EXT, 'src/shared/fonts', `${f}.woff2`)).toString('base64')}`;
  require(path.join(EXT, 'src/shared/mascot.js'));
  const { mascot } = globalThis.TM;
  const css = `
    @font-face{font-family:Fredoka;font-weight:600;src:url(${font('fredoka-latin-600-normal')})}
    @font-face{font-family:Figtree;font-weight:500;src:url(${font('figtree-latin-500-normal')})}
    @font-face{font-family:Figtree;font-weight:800;src:url(${font('figtree-latin-800-normal')})}
    *{box-sizing:border-box} body{margin:0;width:1280px;height:800px;overflow:hidden;font-family:Figtree,system-ui,sans-serif;
      background:radial-gradient(1200px 700px at 80% 20%,#2A2F80 0%,#13163F 55%,#0B0D29 100%);color:#F3F2FF;position:relative}
    .stars{position:absolute;inset:0;background-image:radial-gradient(1.5px 1.5px at 12% 18%,#fff8 50%,transparent 51%),radial-gradient(1px 1px at 30% 70%,#fff6 50%,transparent 51%),radial-gradient(1.5px 1.5px at 44% 32%,#fff5 50%,transparent 51%),radial-gradient(1px 1px at 8% 82%,#fff7 50%,transparent 51%),radial-gradient(1px 1px at 38% 90%,#fff5 50%,transparent 51%),radial-gradient(1.5px 1.5px at 22% 48%,#fff4 50%,transparent 51%)}
    .left{position:absolute;left:72px;top:0;bottom:0;width:470px;display:flex;flex-direction:column;justify-content:center}
    .brand{display:flex;align-items:center;gap:12px;font:600 21px Fredoka,sans-serif;color:#F3F2FF;margin-bottom:34px}
    .mo{position:absolute;left:400px;top:120px;filter:drop-shadow(0 14px 18px #0007)} .mo::before{content:"";position:absolute;inset:-25%;border-radius:50%;background:radial-gradient(closest-side,#5C70FF77,#8B5CF633 58%,transparent)}
    .mo svg{position:relative}
    .brand img{width:44px;height:44px;border-radius:12px;box-shadow:0 0 0 3px #fffe}
    h1{font:600 56px/1.04 Fredoka,sans-serif;letter-spacing:-.5px;margin:0}
    p{font:500 22px/1.45 Figtree,sans-serif;color:#B4B6E4;margin:22px 0 0}
    .chip{display:inline-block;align-self:flex-start;margin-top:28px;border-radius:99px;padding:7px 16px;font:800 15px Figtree,sans-serif}
    .free{background:rgba(94,233,181,.16);color:#5EE9B5} .paid{background:rgba(196,181,253,.18);color:#C4B5FD}
    .shop{position:absolute;right:56px;top:56px;width:600px;height:688px;border-radius:18px;background:#F4F4F6;overflow:hidden;box-shadow:0 30px 80px -20px #0009}
    .bar{height:44px;background:#E4E4EA;display:flex;align-items:center;gap:8px;padding:0 16px;font:500 14px Figtree,sans-serif;color:#555}
    .bar i{width:11px;height:11px;border-radius:99px;background:#CFCFD6;display:inline-block}
    .url{margin-left:14px;background:#fff;border-radius:99px;padding:5px 14px;flex:1}
    .sk{margin:26px 28px 0;display:grid;gap:14px}
    .sk div{height:14px;border-radius:7px;background:#E2E2E8} .sk .h{height:26px;width:55%;background:#D6D6DE}
    .sk .row{display:flex;gap:14px;height:auto;background:none} .sk .row b{width:70px;height:88px;border-radius:8px;background:#E2E2E8;display:block}
    .card{position:absolute;right:80px;bottom:40px;width:auto;max-width:368px;max-height:720px;border-radius:24px;filter:drop-shadow(0 24px 40px #0008)}
    .page{position:absolute;right:56px;top:56px;width:600px;height:688px;border-radius:18px;overflow:hidden;box-shadow:0 30px 80px -20px #0009}
    .page img{display:block;width:600px}`;
  const skeleton = (url) => `<div class="shop"><div class="bar"><i></i><i></i><i></i><span class="url">${url}</span></div><div class="sk">
    <div class="h"></div><div style="width:80%"></div><div style="width:65%"></div>
    <div class="row"><b></b><div style="flex:1;display:grid;gap:10px;background:none;height:auto"><div style="width:70%"></div><div style="width:40%"></div></div></div>
    <div class="row"><b></b><div style="flex:1;display:grid;gap:10px;background:none;height:auto"><div style="width:60%"></div><div style="width:35%"></div></div></div>
    <div style="width:50%"></div><div style="width:75%"></div></div></div>`;
  const frame = ({ title, sub, chip, card, url, page, mood }) => `<!doctype html><html><head><style>${css}</style></head><body><div class="stars"></div>
    <div class="mo">${mascot(mood, { size: 110 })}</div>
    <div class="left"><div class="brand"><img src="${icon}">Till Morning</div><h1>${title}</h1><p>${sub}</p>${chip}</div>
    ${page ? `<div class="page"><img src="${img(page)}"></div>` : `${skeleton(url)}<img class="card" src="${img(card)}">`}</body></html>`;
  const free = '<span class="chip free">Free for everyone</span>';
  const paid = '<span class="chip paid">With a plan · free for a week</span>';
  const shots = [
    scam && ['1-scam-check.png', { title: 'Spots scam shops before you pay', sub: 'It checks the shop on your computer and tells you why, in plain words. Warning signs, not proof.', chip: free, card: scam, url: 'nike-outlet-uk.shop/checkout', mood: 'alarm' }],
    ['2-take-one-out.png', { title: 'Over budget? It says by how much', sub: 'On the big UK shops it also finds the one thing to take out to fit, and shows you where it is.', chip: paid, card: path.join(OUT, 'card-fit.png'), url: 'asos.com/checkout', mood: 'hmm' }],
    ['3-night-lock.png', { title: 'Late-night basket? Sleep on it', sub: 'Browse all night. Checkout opens at 07:00, and your basket waits till morning.', chip: paid, card: path.join(OUT, 'card-night.png'), url: 'asos.com/checkout', mood: 'sleepy' }],
    ['4-counted-orders.png', { title: 'Klarna counted in full', sub: 'Real orders are counted on the thank-you page, with pay-later as the whole price and what’s still to pay.', chip: paid, card: path.join(OUT, 'card-counted.png'), url: 'asos.com/checkout/confirmation', mood: 'happy' }],
    ['5-spending-report.png', { title: 'Your month, from your own log', sub: 'Week or month, by kind of shop, with returns taken off. No bank link. It stays on your computer.', chip: paid, page: path.join(OUT, 'page-report.png'), mood: 'calm' }],
    ['6-no-buy-month.png', { title: 'A no-buy month that sticks', sub: 'Pause the kinds of shop you pick. Essentials still go through, after a minute.', chip: paid, card: path.join(OUT, 'card-nobuy.png'), url: 'asos.com/checkout', mood: 'sleepy' }],
  ].filter(Boolean);
  const comp = await context.newPage();
  await comp.setViewportSize({ width: 1280, height: 800 });
  for (const [file, s] of shots) {
    await comp.setContent(frame(s));
    await comp.waitForTimeout(150);
    await comp.screenshot({ path: path.join(OUT, file), scale: 'css' });
  }

  // Small promo tile and marquee.
  const promo = (w, h, big) => `<!doctype html><html><head><style>${css} body{width:${w}px;height:${h}px}
    .t{position:absolute;inset:0;display:flex;align-items:center;gap:${big ? 40 : 18}px;padding:0 ${big ? 110 : 30}px}
    .t img{width:${big ? 150 : 76}px;height:${big ? 150 : 76}px;border-radius:${big ? 36 : 18}px;box-shadow:0 16px 40px -10px #000a}
    .t h1{font-size:${big ? 76 : 36}px} .t p{font-size:${big ? 28 : 16}px;margin-top:${big ? 16 : 8}px}
    .t .m{position:absolute;right:${big ? 120 : 18}px;bottom:${big ? 70 : 16}px;filter:drop-shadow(0 12px 16px #0007)}</style></head><body><div class="stars"></div>
    <div class="t"><img src="${icon}"><span class="m">${mascot('sleepy', { size: big ? 190 : 70 })}</span><div><h1>Till Morning</h1><p>Sleep on it. Spot the scam.${big ? '<br>A pause and a scam check at checkout.' : ''}</p></div></div></body></html>`;
  await comp.setViewportSize({ width: 440, height: 280 });
  await comp.setContent(promo(440, 280, false));
  await comp.screenshot({ path: path.join(OUT, 'promo-small-440x280.png'), scale: 'css' });
  await comp.setViewportSize({ width: 1400, height: 560 });
  await comp.setContent(promo(1400, 560, true));
  await comp.screenshot({ path: path.join(OUT, 'promo-marquee-1400x560.png'), scale: 'css' });

  for (const f of fs.readdirSync(OUT)) if (/^(card|page)-/.test(f)) fs.unlinkSync(path.join(OUT, f));
  await context.close();
  server.close();
  console.log(`wrote ${fs.readdirSync(OUT).join(', ')} to ${OUT}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
