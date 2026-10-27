// The Till Morning wait rule, ported from TmRules in targets/SafariExtension/TmInbox.swift:
// 1 hour for every £10 (1 hour up to £20), doubled in sale week, and never ready during your night.
// Your night is the night lock's hours (23:00 to 07:00 unless you change them): a basket that would
// come back in it waits till the night ends, with the chip "Would end at night, so 07:00". "Not sure"
// waits till the night ends. (Before 0.9.0 the night was fixed at 22:00 to 08:00.)
// Classic script: works in the service worker (importScripts), content scripts and pages.
(function (root) {
  const TM = (root.TM = root.TM || {});

  const BAND_HOURS = { under20: 1, '20to50': 3, '50to100': 8, over100: 12 };
  const BAND_LABEL = { unsure: 'Not sure', under20: 'Under £20', '20to50': '£20 to £50', '50to100': '£50 to £100', over100: 'Over £100' };
  const HOUR = 3600 * 1000;
  const NIGHT = { from: 23, to: 7 };
  const hh = (h) => `${String(h).padStart(2, '0')}:00`;

  // The next time it's `hour`:00 after `after`.
  function nextMorning(after, hour = NIGHT.to) {
    const d = new Date(after);
    d.setHours(hour, 0, 0, 0);
    if (d <= after) d.setDate(d.getDate() + 1);
    return d;
  }
  const next8am = (after) => nextMorning(after, 8);

  // Returns { ready: Date, why: [chip text] }. `night` is your night's hours, { from, to }.
  function wait({ band = 'exact', price = null, sale = false, now = new Date(), night = NIGHT } = {}) {
    const why = [];
    const from = Number.isInteger(night && night.from) ? night.from : NIGHT.from;
    const to = Number.isInteger(night && night.to) ? night.to : NIGHT.to;
    if (band === 'unsure') {
      why.push(`Not sure? It waits till ${hh(to)}`);
      return { ready: nextMorning(now, to), why };
    }
    let hours;
    if (band === 'exact' && typeof price === 'number') {
      hours = price <= 20 ? 1 : Math.round(price / 10);
      why.push(price <= 20 ? '£20 or less: 1 h' : `£${Math.round(price)}: ${hours} h`);
    } else {
      hours = BAND_HOURS[band] || 1;
      why.push(`${BAND_LABEL[band] || band}: ${hours} h`);
    }
    if (sale) {
      hours *= 2;
      why.push('Sale week: ×2');
    }
    let ready = new Date(now.getTime() + hours * HOUR);
    if (from !== to && isNight(ready, from, to)) {
      ready = nextMorning(ready, to);
      why.push(`Would end at night, so ${hh(to)}`);
    }
    return { ready, why };
  }

  function duration(ms) {
    const mins = Math.max(1, Math.round(ms / 60000));
    const h = Math.floor(mins / 60), m = mins % 60;
    if (h === 0) return `${m} min`;
    return m === 0 ? `${h} h` : `${h} h ${m} min`;
  }

  const pad = (n) => String(n).padStart(2, '0');
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

  function readyLabel(date, now = new Date()) {
    const d = new Date(date);
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (sameDay(d, now)) return `${hm} today`;
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    if (sameDay(d, tomorrow)) return `${hm} tomorrow`;
    return `${hm} ${d.toLocaleDateString('en-GB', { weekday: 'long' })}`;
  }

  function workTime(price, wage = 12) {
    return duration((price / (wage > 0 ? wage : 12)) * HOUR);
  }

  // £5, £86.50, £1,234. Pence only when there are some.
  function money(v) {
    return Number.isInteger(v) ? `£${v.toLocaleString('en-GB')}` : pounds(v);
  }
  // Always with pence, for rows of figures: £35.00.
  function pounds(v) {
    return `£${Number(v).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  // Night lock: 23:00–07:00 by default, as in the iPhone app.
  function isNight(now = new Date(), from = 23, to = 7) {
    const h = now.getHours();
    return from > to ? h >= from || h < to : h >= from && h < to;
  }

  const items = (n) => `${n} item${n === 1 ? '' : 's'}`;

  TM.rules = { wait, NIGHT, hh, nextMorning, next8am, duration, readyLabel, workTime, money, pounds, isNight, items };
})(typeof globalThis !== 'undefined' ? globalThis : this);
