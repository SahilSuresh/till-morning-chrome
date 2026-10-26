// A small stand-in for the Chrome APIs the service worker uses, so it can be tested without a browser.
function fakeChrome() {
  const data = {};
  const listeners = (name) => {
    const list = [];
    return { addListener: (f) => list.push(f), fire: (...a) => list.map((f) => f(...a)), name };
  };
  const chrome = {
    _data: data,
    _alarms: new Map(),
    _notes: new Map(),
    _tabs: [],
    _closed: [],
    _scripts: new Map(),
    _allSites: false,
    storage: {
      local: {
        get: async (keys) => {
          const ks = typeof keys === 'string' ? [keys] : keys;
          return Object.fromEntries(ks.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
        },
        set: async (items) => { Object.assign(data, structuredClone(items)); },
        clear: async () => { for (const k of Object.keys(data)) delete data[k]; },
      },
      onChanged: listeners('storage'),
    },
    alarms: {
      create: async (name, info) => {
        const when = info.when ?? Date.now() + (info.delayInMinutes ?? info.periodInMinutes ?? 0) * 60000;
        chrome._alarms.set(name, { name, scheduledTime: when, ...(info.periodInMinutes ? { periodInMinutes: info.periodInMinutes } : {}) });
      },
      get: async (name) => chrome._alarms.get(name),
      getAll: async () => [...chrome._alarms.values()],
      clear: async (name) => chrome._alarms.delete(name),
      onAlarm: listeners('alarm'),
    },
    notifications: {
      create: async (id, opts) => { chrome._notes.set(id, opts); return id; },
      clear: async (id) => chrome._notes.delete(id),
      onButtonClicked: listeners('button'),
      onClicked: listeners('click'),
    },
    tabs: { create: async (t) => { chrome._tabs.push(t); return t; }, remove: async (id) => { chrome._closed.push(id); } },
    permissions: {
      contains: async () => chrome._allSites,
      onAdded: listeners('added'),
      onRemoved: listeners('removed'),
    },
    scripting: {
      getRegisteredContentScripts: async ({ ids }) => [...chrome._scripts.values()].filter((x) => ids.includes(x.id)),
      registerContentScripts: async (list) => { for (const x of list) chrome._scripts.set(x.id, x); },
      unregisterContentScripts: async ({ ids }) => { for (const id of ids) chrome._scripts.delete(id); },
    },
    runtime: {
      getManifest: () => require('../manifest.json'),
      onMessage: listeners('message'),
      onStartup: listeners('startup'),
      onInstalled: listeners('installed'),
      getURL: (p) => `chrome-extension://test/${p}`,
      lastError: null,
    },
  };
  // Send a message the way a content script would, and wait for the answer.
  chrome.send = (message, sender = {}) =>
    new Promise((resolve) => {
      const kept = chrome.runtime.onMessage.fire(message, sender, resolve);
      if (!kept.includes(true)) resolve(undefined);
    });
  return chrome;
}

// A Date whose "now" the test sets.
function clock(start) {
  let now = start.getTime();
  class FixedDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  return { Date: FixedDate, set: (d) => { now = d.getTime(); }, now: () => now };
}

// fetch for the service worker: extension files come from disk; the registry answers from a table.
function fakeFetch(root, rdap = {}, revenuecat = {}) {
  const fs = require('node:fs');
  const path = require('node:path');
  const calls = [];
  const reply = (status, body, type = 'application/json') => ({
    ok: status < 400, status, url: '', headers: { get: () => type },
    json: async () => JSON.parse(body), text: async () => body,
  });
  const requests = [];
  const f = async (url, opts = {}) => {
    calls.push(String(url));
    requests.push({ url: String(url), headers: { ...(opts.headers || {}) } });
    const u = new URL(url);
    if (u.host === 'api.revenuecat.com') {
      const id = decodeURIComponent(u.pathname.split('/').pop());
      const a = typeof revenuecat === 'function' ? revenuecat(id) : revenuecat[id];
      if (a instanceof Error) throw a;
      return a ? reply(200, JSON.stringify(a)) : reply(200, JSON.stringify({ subscriber: { entitlements: {}, subscriptions: {}, management_url: null } }));
    }
    if (u.protocol === 'chrome-extension:') return reply(200, fs.readFileSync(path.join(root, u.pathname), 'utf8'), 'text/plain');
    if (u.href === 'https://data.iana.org/rdap/dns.json') {
      return reply(200, JSON.stringify({ services: [[['com', 'net'], ['https://rdap.verisign.com/com/v1/']], [['uk'], ['https://rdap.nominet.uk/uk/']], [['shop'], ['https://rdap.centralnic.com/shop/']]] }));
    }
    const m = u.pathname.match(/\/domain\/(.+)$/);
    if (m && rdap[decodeURIComponent(m[1])]) return reply(200, JSON.stringify(rdap[decodeURIComponent(m[1])]));
    return reply(404, '{}');
  };
  f.calls = calls;
  f.requests = requests;
  return f;
}

module.exports = { fakeChrome, clock, fakeFetch };
