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
    storage: {
      local: {
        get: async (keys) => {
          const ks = typeof keys === 'string' ? [keys] : keys;
          return Object.fromEntries(ks.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]));
        },
        set: async (items) => { Object.assign(data, structuredClone(items)); },
      },
      onChanged: listeners('storage'),
    },
    alarms: {
      create: async (name, info) => { chrome._alarms.set(name, { name, scheduledTime: info.when }); },
      getAll: async () => [...chrome._alarms.values()],
      onAlarm: listeners('alarm'),
    },
    notifications: {
      create: async (id, opts) => { chrome._notes.set(id, opts); return id; },
      clear: async (id) => chrome._notes.delete(id),
      onButtonClicked: listeners('button'),
      onClicked: listeners('click'),
    },
    tabs: { create: async (t) => { chrome._tabs.push(t); return t; } },
    runtime: {
      onMessage: listeners('message'),
      onStartup: listeners('startup'),
      onInstalled: listeners('installed'),
      getURL: (p) => `chrome-extension://test/${p}`,
      lastError: null,
    },
  };
  // Send a message the way a content script would, and wait for the answer.
  chrome.send = (message) =>
    new Promise((resolve) => {
      const kept = chrome.runtime.onMessage.fire(message, {}, resolve);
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

module.exports = { fakeChrome, clock };
