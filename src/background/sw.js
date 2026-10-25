// Till Morning service worker: answers the checkout card, keeps the waiting room, and brings
// parked baskets back with a notification when they're ready. Nothing here uses the network.
importScripts('/src/shared/rules.js', '/src/shared/store.js');

const { rules, store } = self.TM;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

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

// ---- Ready: bring the basket back -------------------------------------------------------------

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

// Messages from the checkout card and the waiting room page. Status changes live here only.
const handlers = {
  wait: answerWait,
  park,
  remind,
  open: ({ id }) => openBasket(id).then(() => ({ ok: true })),
  letGo: ({ id }) => letGo(id).then(() => ({ ok: true })),
};
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message && message.type];
  if (!handler) return false;
  handler(message).then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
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
chrome.runtime.onStartup.addListener(restoreAlarms);
chrome.runtime.onInstalled.addListener(restoreAlarms);
