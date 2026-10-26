// Everything Till Morning keeps lives in chrome.storage.local, on this computer only.
// Classic script: used by the service worker (importScripts) and the extension's own pages.
(function (root) {
  const TM = (root.TM = root.TM || {});

  const DEFAULT_SETTINGS = {
    wage: 12, // £ an hour, for "that's about 7 h of your work"
    sale: false, // sale week doubles the wait
    nightLock: { on: true, from: 23, to: 7 },
    // Budget: a monthly amount, a per-order cap, or both. The month starts on payday (1 to 28).
    budget: { monthly: null, perOrder: null, payday: 1 },
    trusted: [], // shops you said you trust: no more scam warnings for them
    // No-buy month: { from, to, types: ['Fashion', ...], setAt } or null (see ledger.noBuy).
    noBuy: null,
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
    return {
      ...DEFAULT_SETTINGS,
      ...(s || {}),
      nightLock: { ...DEFAULT_SETTINGS.nightLock, ...((s && s.nightLock) || {}) },
      budget: { ...DEFAULT_SETTINGS.budget, ...((s && s.budget) || {}) },
    };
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

  // Lists kept by key: 'orders' (counted orders), 'seen' (totals read at checkout, not counted),
  // 'moments' (over-budget checks and what happened). Each is capped so storage stays small.
  const CAPS = { orders: 2000, seen: 50, moments: 500 };
  async function list(key) {
    const { [key]: l } = await get(key);
    return Array.isArray(l) ? l : [];
  }
  const add = inTurn(async (key, entry, keep = () => true) => {
    const l = (await list(key)).filter(keep);
    l.push(entry);
    await set({ [key]: l.slice(-CAPS[key]) });
    return entry;
  });
  const update = inTurn(async (key, id, patch) => {
    const l = await list(key);
    const i = l.findIndex((x) => x.id === id);
    if (i === -1) return null;
    l[i] = { ...l[i], ...patch };
    await set({ [key]: l });
    return l[i];
  });

  // Read, decide and write in one turn: fn(list) returns { list, result }; no list means no write.
  const edit = inTurn(async (key, fn) => {
    const out = fn(await list(key));
    if (out.list) await set({ [key]: out.list.slice(-CAPS[key]) });
    return out.result;
  });

  // The free week and the plan (see plan.js).
  async function planRecord() {
    const { plan } = await get('plan');
    return plan && typeof plan === 'object' ? plan : {};
  }
  const savePlan = inTurn(async (patch) => {
    const next = { ...(await planRecord()), ...patch };
    await set({ plan: next });
    return next;
  });

  // "Delete everything": the log, baskets, settings and caches go. The plan record stays, so the
  // free week can't start over and a paid plan keeps working.
  const wipe = inTurn(async () => {
    const { plan } = await get('plan');
    await chrome.storage.local.clear();
    if (plan) await set({ plan });
  });

  TM.store = { DEFAULT_SETTINGS, settings, saveSettings, parked, addParked, updateParked, removeParked, list, add, update, edit, planRecord, savePlan, wipe };
})(typeof globalThis !== 'undefined' ? globalThis : this);
