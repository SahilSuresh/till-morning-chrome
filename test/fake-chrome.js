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
      create: async (name, info) => { chrome._alarms.set(name, { name, scheduledTime: info.when }); },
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
function fakeFetch(root, rdap = {}) {
  const fs = require('node:fs');
  const path = require('node:path');
  const calls = [];
  const reply = (status, body, type = 'application/json') => ({
    ok: status < 400, status, url: '', headers: { get: () => type },
    json: async () => JSON.parse(body), text: async () => body,
  });
  const f = async (url) => {
    calls.push(String(url));
    const u = new URL(url);
    if (u.protocol === 'chrome-extension:') return reply(200, fs.readFileSync(path.join(root, u.pathname), 'utf8'), 'text/plain');
    if (u.href === 'https://data.iana.org/rdap/dns.json') {
      return reply(200, JSON.stringify({ services: [[['com', 'net'], ['https://rdap.verisign.com/com/v1/']], [['uk'], ['https://rdap.nominet.uk/uk/']], [['shop'], ['https://rdap.centralnic.com/shop/']]] }));
    }
    const m = u.pathname.match(/\/domain\/(.+)$/);
    if (m && rdap[decodeURIComponent(m[1])]) return reply(200, JSON.stringify(rdap[decodeURIComponent(m[1])]));
    return reply(404, '{}');
  };
  f.calls = calls;
  return f;
}

module.exports = { fakeChrome, clock, fakeFetch };
