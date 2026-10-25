// Everything Till Morning keeps lives in chrome.storage.local, on this computer only.
// Classic script: used by the service worker (importScripts) and the extension's own pages.
(function (root) {
  const TM = (root.TM = root.TM || {});

  const DEFAULT_SETTINGS = {
    wage: 12, // £ an hour, for "that's about 7 h of your work"
    sale: false, // sale week doubles the wait
    nightLock: { on: true, from: 23, to: 7 },
    limit: null, // monthly limit in £, null when not set
  };

  const get = (keys) => chrome.storage.local.get(keys);
  const set = (items) => chrome.storage.local.set(items);

  // Every change is read, edit, write. Two at once (an alarm going off while you tap "Let it go")
  // would each write their own copy and one would be lost, so changes wait their turn.
  let queue = Promise.resolve();
  const inTurn = (fn) => (...args) => {
    const run = queue.then(() => fn(...args));
    queue = run.catch(() => {});
    return run;
  };

  async function settings() {
    const { settings: s } = await get('settings');
    return { ...DEFAULT_SETTINGS, ...(s || {}), nightLock: { ...DEFAULT_SETTINGS.nightLock, ...((s && s.nightLock) || {}) } };
  }
  const saveSettings = inTurn(async (patch) => {
    const s = await settings();
    await set({ settings: { ...s, ...patch } });
  });

  // The waiting room: baskets parked till morning, and "remind me in 1 hour" notes.
  async function parked() {
    const { parked: list } = await get('parked');
    return Array.isArray(list) ? list : [];
  }
  const addParked = inTurn(async (entry) => {
    const list = await parked();
    list.push(entry);
    await set({ parked: list });
    return entry;
  });
  const updateParked = inTurn(async (id, patch) => {
    const list = await parked();
    const i = list.findIndex((p) => p.id === id);
    if (i === -1) return null;
    list[i] = { ...list[i], ...patch };
    await set({ parked: list });
    return list[i];
  });
  const removeParked = inTurn(async (id) => {
    await set({ parked: (await parked()).filter((p) => p.id !== id) });
  });

  TM.store = { DEFAULT_SETTINGS, settings, saveSettings, parked, addParked, updateParked, removeParked };
})(typeof globalThis !== 'undefined' ? globalThis : this);
