// Till Morning service worker: answers the checkout card, keeps the waiting room and the spending
// log, and brings parked baskets back with a notification when they're ready. All changes to stored
// lists happen here, one at a time. Nothing here uses the network.
importScripts(
  '/src/shared/rules.js', '/src/shared/store.js', '/src/shared/ledger.js',
  '/src/engine/scamcheck.js', '/src/engine/context.js', '/src/engine/rdap.js',
);

const { rules, store, ledger, scam, scamContext, rdap } = self.TM;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const HOUR = 3600 * 1000;

// ---- The checkout card ------------------------------------------------------------------------

async function answerWait({ price }) {
  const s = await store.settings();
  const now = new Date();
  const w = rules.wait({ band: typeof price === 'number' ? 'exact' : 'unsure', price, sale: s.sale, now });
  return {
    waits: rules.duration(w.ready - now),
    ready: rules.readyLabel(w.ready, now),
    why: w.why,
    work: typeof price === 'number' ? rules.workTime(price, s.wage) : '',
    night: s.nightLock.on && rules.isNight(now, s.nightLock.from, s.nightLock.to),
    nightEnds: `${String(s.nightLock.to).padStart(2, '0')}:00`,
  };
}

// Where the month stands: spent so far, the budget, what's left.
async function meter(now = new Date()) {
  const s = await store.settings();
  const month = ledger.month(now, s.budget.payday);
  const spent = ledger.spent(await store.list('orders'), month);
  return { month: month.name, label: month.label, resets: ledger.resets(month), spent, budget: s.budget };
}

// At checkout: note the total (it doesn't count until the order goes through), then answer the card
// with the wait, the month so far, and whether this basket is over the budget.
async function checkout({ price, items, host, payLater }) {
  const now = Date.now();
  if (typeof price === 'number') {
    await store.add('seen', { host, total: price, items: items ?? null, payLater: payLater || null, at: now }, (x) => now - x.at < 7 * 24 * HOUR);
  }
  const [wait, m] = await Promise.all([answerWait({ price }), meter(new Date(now))]);
  return { ...wait, meter: m, over: ledger.over(price, m.budget, m.spent) };
}

// What happened at an over-budget check: parked, back to the basket, or "Yes, I'm sure".
async function moment({ host, total, by, outcome }) {
  await store.add('moments', { id: newId(), host, total, by, outcome, at: Date.now() });
  return { ok: true };
}

async function park({ price, items, host, url, what }) {
  const s = await store.settings();
  const now = new Date();
  const w = rules.wait({ band: typeof price === 'number' ? 'exact' : 'unsure', price, sale: s.sale, now });
  const entry = await store.addParked({
    id: newId(), kind: 'park', host, url, what: what || `${host} basket`, total: price ?? null, items: items ?? null,
    parkedAt: now.getTime(), readyAt: w.ready.getTime(), status: 'waiting',
  });
  await chrome.alarms.create(`park:${entry.id}`, { when: entry.readyAt });
  return { ok: true, id: entry.id, ready: rules.readyLabel(w.ready, now) };
}

async function remind({ price, items, host, url, what }) {
  const now = Date.now();
  const entry = await store.addParked({
    id: newId(), kind: 'remind', host, url, what: what || `${host} basket`, total: price ?? null, items: items ?? null,
    parkedAt: now, readyAt: now + 60 * 60 * 1000, status: 'waiting',
  });
  await chrome.alarms.create(`remind:${entry.id}`, { when: entry.readyAt });
  return { ok: true, id: entry.id, ready: rules.readyLabel(new Date(entry.readyAt)) };
}

// ---- Counted orders -----------------------------------------------------------------------------

// A thank-you page: count the order. If the page shows no total, use the total read at this shop's
// checkout in the last two hours. The same order (by its number, or same shop and total within ten
// minutes) is only counted once.
async function order({ host, total, items, payLater, ref }) {
  const now = Date.now();
  let amount = typeof total === 'number' ? total : null;
  let pay = payLater || null;
  if (amount === null) {
    const seen = (await store.list('seen')).filter((x) => x.host === host && now - x.at < 2 * HOUR).pop();
    if (!seen) return { ok: false, reason: 'no-total' };
    amount = seen.total;
    pay = pay || seen.payLater;
  }
  const entry = {
    id: newId(), host, total: amount, items: items ?? null, at: now, status: 'counted', source: 'page',
    payLater: pay, plan: pay ? ledger.plan(amount, pay, now) : null, ref: ref || null,
  };
  const dupe = await store.edit('orders', (orders) => {
    const d = orders.find((o) => o.host === host && o.source === 'page' &&
      (ref ? o.ref === ref : !o.ref && o.total === amount && now - o.at < 10 * 60 * 1000));
    return d ? { result: d } : { list: [...orders, entry], result: null };
  });
  if (dupe) return { ok: false, reason: 'already-counted', id: dupe.id };
  return { ok: true, order: entry, ...(await counted(now)) };
}

async function counted(now) {
  const m = await meter(new Date(now));
  return { meter: m, stillToPay: ledger.stillToPay(await store.list('orders'), now) };
}

// Fixes from the counted card and the report: "Not an order", "Sent it back", or undo either.
async function fixOrder({ id, status }) {
  if (!['counted', 'returned', 'not-order'].includes(status)) return { ok: false };
  const entry = await store.update('orders', id, { status, returnedAt: status === 'returned' ? Date.now() : null });
  return { ok: !!entry };
}

// "Add an order": something bought on the phone or in a shop the extension doesn't read.
async function addOrder({ host, total, at, payLater }) {
  const amount = Math.round(Number(total) * 100) / 100;
  if (!(amount > 0) || !String(host || '').trim()) return { ok: false };
  const when = Number(at) || Date.now();
  const pay = ledger.PLANS[payLater] ? payLater : null;
  const entry = await store.add('orders', {
    id: newId(), host: String(host).trim().slice(0, 60), total: amount, items: null, at: when, status: 'counted', source: 'manual',
    payLater: pay, plan: pay ? ledger.plan(amount, pay, when) : null, ref: null,
  });
  return { ok: true, order: entry };
}

// ---- The shop check -----------------------------------------------------------------------------

// A countdown that starts again on a later visit is a fake deadline. The test crawler checked this
// with a second visit; here the second visit is yours: each page's timer is remembered for 6 hours.
async function timerCheck(domain, pages) {
  const page = pages.find((p) => typeof p.timer === 'number');
  if (!page) return null;
  const key = `${domain}|${String(page.url).split('#')[0]}`;
  const now = Date.now();
  const { timers = {} } = await chrome.storage.local.get('timers');
  const prev = timers[key];
  timers[key] = { t: page.timer, at: now };
  const keys = Object.keys(timers);
  if (keys.length > 300) delete timers[keys[0]];
  await chrome.storage.local.set({ timers });
  if (!prev || now - prev.at > 6 * HOUR) return null;
  const elapsed = Math.round((now - prev.at) / 1000);
  return { t1: prev.t, t2: page.timer, elapsed, reset: page.timer > prev.t - elapsed / 2 };
}

// Runs the frozen engine on what the page gathered. The registry is asked about the domain (and only
// the domain), except for the 100,000 most-visited sites, where the answer can't change the verdict.
const WEIGHT = { strong: 0, medium: 1, weak: 2 };
async function scan({ snapshot }) {
  if (!snapshot || !Array.isArray(snapshot.pages) || !snapshot.pages.length || !snapshot.host) return { ok: false };
  const domain = scam.registrableDomain(snapshot.host);
  const s = await store.settings();
  if ((s.trusted || []).includes(domain)) return { ok: true, domain, level: 'trusted', reasons: [] };
  const ctx = await scamContext.load();
  const top = !!ctx.topSites.get(domain);
  const snap = {
    ...snapshot,
    rdap: top ? null : await rdap.lookup(domain),
    timer: await timerCheck(domain, snapshot.pages),
  };
  const r = scam.analyze(snap, { ...ctx, trusted: s.trusted || [] });
  return {
    ok: true,
    domain,
    level: r.level,
    reasons: r.reasons,
    // Every reason, strongest first (the engine's own order); the card shows the first four.
    all: [...r.signals].sort((a, b) => WEIGHT[a.weight] - WEIGHT[b.weight]).map((x) => x.reason),
    count: r.signals.length,
    signals: r.signals.map((x) => x.id),
    anchors: r.anchors,
    known: r.anchors.includes('known_retailer') || r.anchors.includes('top_site'),
    lookupFailed: !top && !(snap.rdap && snap.rdap.registered),
  };
}

// "I trust this shop, carry on": no more warnings for it.
async function trust({ domain }) {
  const s = await store.settings();
  const list = [...new Set([...(s.trusted || []), String(domain || '').toLowerCase()])].filter(Boolean).slice(-500);
  await store.saveSettings({ trusted: list });
  return { ok: true };
}

// "Leave this shop": back where you came from, or close the tab if there's nowhere to go back to.
async function leave(message, sender) {
  if (sender && sender.tab && sender.tab.id !== undefined) await chrome.tabs.remove(sender.tab.id);
  return { ok: true };
}

// "Show me how to check": a page of steps anyone can take, with this shop's name filled in.
async function howto({ domain, reasons, level }) {
  const q = new URLSearchParams({ d: String(domain || ''), l: String(level || '') });
  for (const r of (reasons || []).slice(0, 12)) q.append('r', String(r));
  await chrome.tabs.create({ url: chrome.runtime.getURL(`src/pages/check.html?${q}`) });
  return { ok: true };
}

// ---- Checking every shop's checkout (optional, asked for in the pop-up) ---------------------------
// Without it, the card only appears on the 30 shops in the manifest; "Is this legit?" works anywhere.
const ALL_SITES = ['*://*/*'];
function allSitesScript() {
  const main = chrome.runtime.getManifest().content_scripts[0];
  return { id: 'all-sites', matches: ALL_SITES, excludeMatches: main.matches, js: main.js, runAt: 'document_idle' };
}
async function syncAllSites() {
  const on = await chrome.permissions.contains({ origins: ALL_SITES });
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: ['all-sites'] });
  if (on && !existing.length) await chrome.scripting.registerContentScripts([allSitesScript()]);
  if (!on && existing.length) await chrome.scripting.unregisterContentScripts({ ids: ['all-sites'] });
  return { ok: true, on };
}
chrome.permissions.onAdded.addListener(() => syncAllSites());
chrome.permissions.onRemoved.addListener(() => syncAllSites());

// ---- Ready: bring the basket back ---------------------------------------------------------------

async function ready(id) {
  const entry = await store.updateParked(id, { status: 'ready' });
  if (!entry) return;
  const price = typeof entry.total === 'number' ? ` (${rules.money(entry.total)})` : '';
  const morning = new Date().getHours() < 12;
  await chrome.notifications.create(`tm:${id}`, {
    type: 'basic',
    iconUrl: '/icons/icon-128.png',
    title: entry.kind === 'park' ? (morning ? 'Good morning' : 'Your basket is ready') : 'Your hour is up',
    message: entry.kind === 'park'
      ? `Your ${entry.host} basket${price} waited. Still want it?`
      : `Still want the ${entry.host} basket${price}?`,
    buttons: [{ title: 'Open basket' }, { title: 'Let it go' }],
    requireInteraction: true,
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  const [, id] = alarm.name.split(':');
  if (/^(park|remind):/.test(alarm.name)) ready(id);
});

async function openBasket(id) {
  const entry = await store.updateParked(id, { status: 'opened', decidedAt: Date.now() });
  if (entry && entry.url) await chrome.tabs.create({ url: entry.url });
}
async function letGo(id) {
  await store.updateParked(id, { status: 'let-go', decidedAt: Date.now() });
}

chrome.notifications.onButtonClicked.addListener((nid, button) => {
  if (!nid.startsWith('tm:')) return;
  const id = nid.slice(3);
  (button === 0 ? openBasket(id) : letGo(id)).then(() => chrome.notifications.clear(nid));
});
chrome.notifications.onClicked.addListener((nid) => {
  if (!nid.startsWith('tm:')) return;
  chrome.tabs.create({ url: chrome.runtime.getURL(`src/pages/waiting.html#${nid.slice(3)}`) });
  chrome.notifications.clear(nid);
});

// Messages from the cards and the extension's pages.
const handlers = {
  wait: answerWait,
  checkout,
  moment,
  park,
  remind,
  order,
  fixOrder,
  addOrder,
  meter: () => meter(),
  scan,
  trust,
  leave,
  howto,
  allSites: syncAllSites,
  open: ({ id }) => openBasket(id).then(() => ({ ok: true })),
  letGo: ({ id }) => letGo(id).then(() => ({ ok: true })),
};
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message && message.type];
  if (!handler) return false;
  handler(message, sender).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
  return true; // answer asynchronously
});

// Alarms survive restarts, but re-create any that went missing (e.g. after an update).
async function restoreAlarms() {
  const list = await store.parked();
  const existing = new Set((await chrome.alarms.getAll()).map((a) => a.name));
  for (const p of list) {
    if (p.status !== 'waiting') continue;
    const name = `${p.kind}:${p.id}`;
    if (p.readyAt <= Date.now()) ready(p.id);
    else if (!existing.has(name)) chrome.alarms.create(name, { when: p.readyAt });
  }
}
chrome.runtime.onStartup.addListener(() => { restoreAlarms(); syncAllSites(); });
chrome.runtime.onInstalled.addListener(() => { restoreAlarms(); syncAllSites(); });
