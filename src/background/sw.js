// Till Morning service worker: answers the checkout card, keeps the waiting room and the spending
// log, brings parked baskets back with a notification when they're ready, runs the shop check and
// keeps the free week. All changes to stored lists happen here, one at a time. Network requests
// made from here: the registry lookup of a shop's domain (rdap.js), and, once payments are on,
// asking RevenueCat whether the random plan ID has paid (payments.js).
importScripts(
  '/src/shared/config.js', '/src/shared/rules.js', '/src/shared/store.js', '/src/shared/ledger.js', '/src/shared/plan.js', '/src/shared/payments.js',
  '/src/engine/scamcheck.js', '/src/engine/context.js', '/src/engine/rdap.js',
);

const { config, rules, store, ledger, plan, payments, scam, scamContext, rdap } = self.TM;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const HOUR = 3600 * 1000;

// ---- The checkout card ------------------------------------------------------------------------

async function answerWait({ price }) {
  const s = await store.settings();
  const now = new Date();
  const w = rules.wait({ band: typeof price === 'number' ? 'exact' : 'unsure', price, sale: s.sale, now, night: s.nightLock });
  return {
    waits: rules.duration(w.ready - now),
    ready: rules.readyLabel(w.ready, now),
    why: w.why,
    work: typeof price === 'number' ? rules.workTime(price, s.wage) : '',
    workHours: typeof price === 'number' ? Math.round((price / (s.wage > 0 ? s.wage : 12)) * 100) / 100 : null,
    wage: s.wage > 0 ? s.wage : 12,
    night: s.nightLock.on && rules.isNight(now, s.nightLock.from, s.nightLock.to),
    nightEnds: rules.hh(s.nightLock.to),
    nightFrom: rules.hh(s.nightLock.from),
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
async function checkout({ price, items, host }) {
  const now = Date.now();
  // After the free week, without a plan: no pause and nothing logged. The card only runs the free
  // shop check.
  if (!(await unlocked())) return { locked: true };
  if (typeof price === 'number') {
    await store.add('seen', { host, total: price, items: items ?? null, at: now }, (x) => now - x.at < 7 * 24 * HOUR);
  }
  const [wait, m, s, orders, parked] = await Promise.all([answerWait({ price }), meter(new Date(now)), store.settings(), store.list('orders'), store.parked()]);
  const over = ledger.over(price, m.budget, m.spent);
  // A few facts from your own log, for the card: this shop this month, how parked baskets here went,
  // what's left a day, what's still owed on pay-later.
  const facts = ledger.checkoutFacts({ orders, parked, budget: s.budget }, host, price, now, { over: !!over });
  return { ...wait, meter: m, over, noBuy: noBuyAt(s.noBuy, host, now), facts };
}

// ---- No-buy month -------------------------------------------------------------------------------

// What the checkout card needs when this shop's type is paused, or null.
function noBuyAt(nb, host, now = Date.now()) {
  const type = ledger.paused(nb, host, now);
  if (!type) return null;
  const st = ledger.noBuy(nb, now);
  return { type, name: st.name, day: st.day, of: st.of, until: st.until, later: st.later, types: st.types, setOn: nb.setAt ? ledger.dayLabel(nb.setAt) : null };
}

// Start one (today, or on the 1st of next month) with the shop types to pause, or end it early.
async function noBuy({ action, start, types }) {
  if (action === 'end') {
    await store.saveSettings({ noBuy: null });
    return { ok: true, noBuy: null };
  }
  if (action !== 'start') return { ok: false };
  if (!(await unlocked())) return { ok: false, reason: 'locked' };
  const picked = [...new Set(types || [])].filter((t) => ledger.NOBUY_TYPES.includes(t));
  if (!picked.length) return { ok: false, reason: 'no-types' };
  const now = new Date();
  const from = start === 'next' ? new Date(now.getFullYear(), now.getMonth() + 1, 1) : now;
  const nb = { ...ledger.noBuyPeriod(from), types: picked, setAt: now.getTime() };
  await store.saveSettings({ noBuy: nb });
  return { ok: true, noBuy: ledger.noBuy(nb, now.getTime()) };
}

// "Save it for February": the basket waits in the waiting room until the month is over, then comes
// back when your night ends (07:00 by default) on the first day after it.
async function saveForLater({ price, items, host, url, what }) {
  if (!(await unlocked())) return { ok: false, reason: 'locked' };
  const s = await store.settings();
  const st = ledger.noBuy(s.noBuy);
  if (!st) return { ok: false, reason: 'no-nobuy' };
  const back = new Date(st.to);
  back.setHours(s.nightLock.to, 0, 0, 0); // the morning your night ends
  const entry = await store.addParked({
    id: newId(), kind: 'park', reason: 'nobuy', host, url, what: what || `${host} basket`, total: price ?? null, items: items ?? null,
    parkedAt: Date.now(), readyAt: back.getTime(), status: 'waiting',
  });
  await chrome.alarms.create(`park:${entry.id}`, { when: entry.readyAt });
  return { ok: true, id: entry.id, ready: ledger.dayLabel(entry.readyAt) };
}

// What happened at an over-budget check: parked, back to the basket, or "Yes, I'm sure".
// No-buy month moments have kind 'nobuy' (saved, essential or closed); the others are over budget.
// A card closed and then opened again from its sign can change its answer: the same id updates it.
async function moment({ id, host, total, by, outcome, kind }) {
  await store.edit('moments', (list) => {
    const i = id ? list.findIndex((m) => m.id === id) : -1;
    if (i !== -1) list[i] = { ...list[i], outcome };
    else list.push({ id: id || newId(), host, total, by: by ?? null, outcome, at: Date.now(), ...(kind === 'nobuy' ? { kind } : {}) });
    return { list };
  });
  return { ok: true };
}

async function park({ price, items, host, url, what }) {
  if (!(await unlocked())) return { ok: false, reason: 'locked' };
  const s = await store.settings();
  const now = new Date();
  const w = rules.wait({ band: typeof price === 'number' ? 'exact' : 'unsure', price, sale: s.sale, now, night: s.nightLock });
  const entry = await store.addParked({
    id: newId(), kind: 'park', host, url, what: what || `${host} basket`, total: price ?? null, items: items ?? null,
    parkedAt: now.getTime(), readyAt: w.ready.getTime(), status: 'waiting', why: w.why,
  });
  await chrome.alarms.create(`park:${entry.id}`, { when: entry.readyAt });
  return { ok: true, id: entry.id, ready: rules.readyLabel(w.ready, now) };
}

async function remind({ price, items, host, url, what }) {
  if (!(await unlocked())) return { ok: false, reason: 'locked' };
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
  if (!(await unlocked())) return { ok: false, reason: 'locked' };
  const now = Date.now();
  let amount = typeof total === 'number' ? total : null;
  let pay = payLater || null;
  if (amount === null) {
    const seen = (await store.list('seen')).filter((x) => x.host === host && now - x.at < 2 * HOUR).pop();
    if (!seen) return { ok: false, reason: 'no-total' };
    amount = seen.total;
  }
  // Pay-later only when the order page says so: a checkout only shows what's on offer.
  if (pay && !ledger.PLANS[pay]) pay = null;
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
// "Paid in full" takes a pay-later plan off an order the page misread.
async function fixOrder({ id, status, full }) {
  if (full) return { ok: !!(await store.update('orders', id, { payLater: null, plan: null })) };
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
  // Readings are only useful for 6 hours, so older ones are dropped (the privacy page says so).
  for (const k of Object.keys(timers)) if (now - timers[k].at > 6 * HOUR) delete timers[k];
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

// A bot check ("Just a moment…") or a page that hasn't drawn yet says nothing about the shop, so it
// gets "Couldn't read this shop yet" rather than a verdict about nothing. (Found in the live check.)
const CHALLENGE_TITLE = /^(just a moment|attention required|checking your browser|please wait|one moment, please|access denied|verify you are human)/i;
const CHALLENGE_TEXT = /verify(ing)? you are (a )?human|checking if the site connection is secure|checking your browser before accessing|needs to review the security of your connection|enable javascript and cookies to continue/i;
function unreadable(snapshot) {
  const live = snapshot.pages.find((p) => p.url === snapshot.url) || snapshot.pages[0];
  const text = String(live.text || '');
  if (CHALLENGE_TITLE.test(String(live.title || '').trim())) return true;
  if (text.length < 2000 && CHALLENGE_TEXT.test(text)) return true;
  return snapshot.pages.reduce((n, p) => n + String(p.text || '').trim().length, 0) < 100;
}

async function scan({ snapshot }) {
  if (!snapshot || !Array.isArray(snapshot.pages) || !snapshot.pages.length || !snapshot.host) return { ok: false };
  const domain = scam.registrableDomain(snapshot.host);
  const s = await store.settings();
  if ((s.trusted || []).includes(domain)) return { ok: true, domain, level: 'trusted', reasons: [] };
  if (unreadable(snapshot)) return { ok: true, domain, level: 'unreadable', reasons: [] };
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
    registered: (snap.rdap && snap.rdap.registered) || null,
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

// ---- A note from calm you -----------------------------------------------------------------------
// Recorded on the note page and kept on this computer only. The checkout card asks for what it says
// first, and for the sound itself only when you press play.
async function note({ full }) {
  const { note: n } = await chrome.storage.local.get('note');
  if (!n || !n.data) return { ok: true, note: null };
  return { ok: true, note: full ? n : { secs: n.secs, text: n.text || '' } };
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
  // After an update the file list can change (0.6.0 added mascot.js): keep the registered one in step.
  if (on && existing.length && existing[0].js.join() !== allSitesScript().js.join()) await chrome.scripting.updateContentScripts([allSitesScript()]);
  if (!on && existing.length) await chrome.scripting.unregisterContentScripts({ ids: ['all-sites'] });
  return { ok: true, on };
}
chrome.permissions.onAdded.addListener(() => syncAllSites());
chrome.permissions.onRemoved.addListener(() => syncAllSites());

// ---- The free week and the plan ------------------------------------------------------------------
// The free week starts when Till Morning is installed and needs no card. When it ends without a
// plan, the pause and the budget switch off straight away; the log and settings are kept, and the
// scam check carries on. (Payments are set in config.js; until then nothing can be bought.)

const unlocked = async () => plan.status(await store.planRecord()).unlocked;
const planPage = () => chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/plan.html') });

async function ensurePlan() {
  let rec = await store.planRecord();
  if (!(rec.trialStart > 0)) rec = await store.savePlan({ trialStart: Date.now(), userId: rec.userId || crypto.randomUUID(), paid: rec.paid || null });
  for (const r of plan.reminders(rec)) await chrome.alarms.create(r.name, { when: r.when });
  // Once payments are on, a daily check keeps a plan's renewals and cancellations up to date.
  if (config.payments && !(await chrome.alarms.get('plan:daily'))) await chrome.alarms.create('plan:daily', { delayInMinutes: 1, periodInMinutes: 24 * 60 });
  return rec;
}

async function planNotice(name) {
  const rec = await store.planRecord();
  const st = plan.status(rec);
  const notice = {
    'plan:trial-remind': st.kind === 'trial' && {
      title: 'Your free week ends in 2 days',
      message: 'No card was taken, so nothing will be charged. Pick a plan to keep the pause. The scam check stays free.',
    },
    'plan:trial-end': st.kind === 'ended' && {
      title: 'Your free week has ended',
      message: 'The pause and budget are off, and your log is kept. The scam check stays on, free.',
    },
    'plan:renew': st.kind === 'paid' && st.renewsAt && {
      title: 'Your yearly plan renews in 7 days',
      message: `${rules.pounds(plan.PRICES.yearly)} on ${ledger.dayLabel(st.renewsAt)}. To cancel, open the plan page: it's one click.`,
    },
  }[name];
  if (!notice) return;
  await chrome.notifications.create(name, { type: 'basic', iconUrl: '/icons/icon-128.png', ...notice });
}

async function planInfo({ refresh } = {}) {
  let rec = await ensurePlan();
  // The plan page asks for a fresh answer when it opens, at most every few minutes.
  if (config.payments && (refresh || !rec.paid) && !(rec.paid && Date.now() - rec.paid.checkedAt < 5 * 60 * 1000)) {
    await checkPaid();
    rec = await store.planRecord();
  }
  return {
    ok: true,
    ...plan.status(rec),
    prices: plan.PRICES,
    payments: !!config.payments,
    founding: config.payments ? payments.founding(config.payments) : null,
    then: config.payments && config.payments.founding ? config.payments.founding.then || null : null,
    canManage: !!(rec.paid && rec.paid.manageUrl),
  };
}

// Choosing a plan happens on RevenueCat's own page. Afterwards Till Morning asks every minute for
// half an hour whether the plan has come through, then once a day.
async function buy({ period }) {
  if (!config.payments) return { ok: false, reason: 'not-open' };
  if (!plan.PRICES[period] && period !== 'founding') return { ok: false, reason: 'no-such-plan' };
  const rec = await ensurePlan();
  const url = payments.checkoutUrl(config.payments, period, rec.userId);
  if (!url) return { ok: false, reason: 'no-such-plan' };
  await store.savePlan({ buyingAt: Date.now() });
  await chrome.alarms.create('plan:poll', { delayInMinutes: 1, periodInMinutes: 1 });
  await chrome.tabs.create({ url });
  return { ok: true };
}

// Changing or cancelling happens on RevenueCat's page for this customer (from its answer).
async function manage() {
  if (!config.payments) return { ok: false, reason: 'not-open' };
  const rec = await store.planRecord();
  if (!(rec.paid && rec.paid.manageUrl)) return { ok: false, reason: 'no-manage-url' };
  await chrome.tabs.create({ url: rec.paid.manageUrl });
  return { ok: true };
}

// Asks RevenueCat about the random plan ID (nothing else is sent) and keeps the answer. If it
// can't be reached, the last answer stands (plan.js gives a paid plan two days' grace).
async function checkPaid() {
  if (!config.payments) return { ok: false, reason: 'not-open' };
  const rec = await ensurePlan();
  const req = payments.statusRequest(config.payments, rec.userId);
  let paid;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10000);
    const res = await fetch(req.url, { headers: req.headers, signal: ctl.signal, credentials: 'omit', cache: 'no-store' });
    clearTimeout(t);
    if (!res.ok) return { ok: false, reason: `http-${res.status}` };
    paid = payments.parse(config.payments, await res.json());
  } catch (e) {
    return { ok: false, reason: 'unreachable' };
  }
  const next = await store.savePlan({ paid: paid || (rec.paid ? { ...rec.paid, active: false, checkedAt: Date.now() } : null) });
  const st = plan.status(next);
  if (st.kind === 'paid' || (next.buyingAt && Date.now() - next.buyingAt > 30 * 60 * 1000)) await chrome.alarms.clear('plan:poll');
  await chrome.alarms.clear('plan:renew');
  for (const r of plan.reminders(next)) await chrome.alarms.create(r.name, { when: r.when });
  return { ok: true, ...st };
}

// "Delete everything" on the privacy page: the log, baskets, settings, caches and their alarms.
async function deleteData() {
  await store.wipe();
  for (const a of await chrome.alarms.getAll()) if (!a.name.startsWith('plan:')) await chrome.alarms.clear(a.name);
  return { ok: true };
}

// ---- Ready: bring the basket back ---------------------------------------------------------------

async function ready(id) {
  // A basket let go early stays let go: its alarm is cleared, and an old one changes nothing.
  const was = (await store.parked()).find((p) => p.id === id);
  if (!was || was.status !== 'waiting') return;
  const entry = await store.updateParked(id, { status: 'ready' });
  if (!entry) return;
  const price = typeof entry.total === 'number' ? ` (${rules.money(entry.total)})` : '';
  const morning = new Date().getHours() < 12;
  await chrome.notifications.create(`tm:${id}`, {
    type: 'basic',
    iconUrl: '/icons/icon-128.png',
    title: entry.reason === 'nobuy' ? 'Your no-buy month is over' : entry.kind === 'park' ? (morning ? 'Good morning' : 'Your basket is ready') : 'Your hour is up',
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
  else if (alarm.name === 'plan:poll' || alarm.name === 'plan:daily') checkPaid();
  else if (alarm.name.startsWith('plan:')) planNotice(alarm.name);
});

async function openBasket(id) {
  const entry = await store.updateParked(id, { status: 'opened', decidedAt: Date.now() });
  if (entry && entry.url) await chrome.tabs.create({ url: entry.url });
}
async function letGo(id) {
  await store.updateParked(id, { status: 'let-go', decidedAt: Date.now() });
  // Let go before it was ready (from the waiting room): no notification later.
  await Promise.all([chrome.alarms.clear(`park:${id}`), chrome.alarms.clear(`remind:${id}`)]);
  await chrome.notifications.clear(`tm:${id}`);
}

chrome.notifications.onButtonClicked.addListener((nid, button) => {
  if (!nid.startsWith('tm:')) return;
  const id = nid.slice(3);
  (button === 0 ? openBasket(id) : letGo(id)).then(() => chrome.notifications.clear(nid));
});
chrome.notifications.onClicked.addListener((nid) => {
  if (nid.startsWith('plan:')) { planPage(); chrome.notifications.clear(nid); return; }
  if (!nid.startsWith('tm:')) return;
  chrome.tabs.create({ url: chrome.runtime.getURL(`src/pages/waiting.html#${nid.slice(3)}`) });
  chrome.notifications.clear(nid);
});

// Messages from the cards and the extension's pages.
// The app's fonts for the cards on shop pages, sent as data so a shop's rules can't block them and
// shop pages can't see the extension's files. Read once per service worker.
const FONT_FILES = ['fredoka-latin-600-normal', 'fredoka-latin-700-normal', 'figtree-latin-500-normal', 'figtree-latin-700-normal', 'figtree-latin-800-normal'];
let fontCache = null;
async function fonts() {
  if (!fontCache) {
    fontCache = Promise.all(FONT_FILES.map(async (name) => {
      const buf = new Uint8Array(await (await fetch(chrome.runtime.getURL(`src/shared/fonts/${name}.woff2`))).arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return { name, data: btoa(bin) };
    })).catch((e) => { fontCache = null; throw e; });
  }
  return { ok: true, fonts: await fontCache };
}

const handlers = {
  fonts,
  wait: answerWait,
  checkout,
  moment,
  park,
  remind,
  order,
  fixOrder,
  addOrder,
  meter: () => meter(),
  noBuy,
  saveForLater,
  scan,
  trust,
  leave,
  howto,
  note,
  allSites: syncAllSites,
  plan: planInfo,
  checkPaid,
  openPlan: () => planPage().then(() => ({ ok: true })),
  buy,
  manage,
  deleteData,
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
chrome.runtime.onStartup.addListener(() => { restoreAlarms(); syncAllSites(); ensurePlan(); });
chrome.runtime.onInstalled.addListener((details) => {
  restoreAlarms();
  syncAllSites();
  ensurePlan();
  // First install: the welcome page explains the free week and asks about checking every shop.
  if (details && details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('src/pages/welcome.html') });
});
