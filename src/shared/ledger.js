// The spending log: budget periods, counted orders, pay-later plans and the report. Plain functions
// over plain data, so the service worker, the pages and the tests all agree on the numbers.
// Classic script: hangs TM.ledger off the shared global.
(function (root) {
  const TM = (root.TM = root.TM || {});
  const DAY = 24 * 3600 * 1000;

  // ---- Periods ---------------------------------------------------------------------------------
  // Fixed names, so every Chrome shows "28 Sep" (ICU says "Sept" in some versions).
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTH = (d) => MONTHS[d.getMonth()];
  const SHORT = (d) => `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
  const dayLabel = (t) => { const d = new Date(t); return `${DAYS[d.getDay()]} ${SHORT(d)}`; }; // "Wed 28 Oct"
  const clampPayday = (p) => Math.min(28, Math.max(1, Math.round(Number(p) || 1)));

  // The budget month runs payday to payday. With payday 28: 28 Sep to 27 Oct, called "October".
  function month(now = new Date(), payday = 1) {
    const day = clampPayday(payday);
    const d = new Date(now);
    let start = new Date(d.getFullYear(), d.getMonth(), day);
    if (start > d) start = new Date(d.getFullYear(), d.getMonth() - 1, day);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, day);
    const last = new Date(end.getTime() - 1);
    return { start, end, name: MONTH(last), label: `${SHORT(start)} to ${SHORT(last)}`, kind: 'month', payday: day };
  }

  // Monday to Sunday.
  function week(now = new Date()) {
    const d = new Date(now);
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
    return { start, end, name: 'This week', label: `${SHORT(start)} to ${SHORT(new Date(end.getTime() - 1))}`, kind: 'week' };
  }

  const within = (t, p) => t >= p.start.getTime() && t < p.end.getTime();

  // "resets on payday, Wed 28 Oct" or "resets Sun 1 Nov".
  function resets(p) {
    const when = dayLabel(p.end);
    return p.payday === 1 ? `resets ${when}` : `resets on payday, ${when}`;
  }

  // ---- Pay-later plans -------------------------------------------------------------------------
  // From each provider's public terms. Shown as "about": the provider's own app has the exact dates.
  const PLANS = {
    Klarna: { n: 3, months: 1 },
    'PayPal Pay in 3': { n: 3, months: 1 },
    'Pay in 3': { n: 3, months: 1 },
    Clearpay: { n: 4, days: 14 },
    Afterpay: { n: 4, days: 14 },
    Zilch: { n: 4, days: 14 },
    Laybuy: { n: 6, days: 7 },
  };

  // £86.50 in 3 is £28.84 today, then £28.83 twice. The first payment takes the odd pennies.
  function plan(total, provider, at = Date.now()) {
    const terms = PLANS[provider];
    if (!terms || !(total > 0)) return null;
    const pence = Math.round(total * 100);
    const base = Math.floor(pence / terms.n);
    const first = pence - base * (terms.n - 1);
    const start = new Date(at);
    return Array.from({ length: terms.n }, (_, i) => {
      const due = terms.months
        ? new Date(start.getFullYear(), start.getMonth() + i * terms.months, start.getDate(), start.getHours(), start.getMinutes())
        : new Date(start.getTime() + i * terms.days * DAY);
      return { amount: (i === 0 ? first : base) / 100, due: due.getTime() };
    });
  }

  // ---- Orders ----------------------------------------------------------------------------------
  // Order: { id, host, total, items, at, status: 'counted'|'returned'|'not-order', source: 'page'|'manual',
  //          payLater, plan: [{amount, due}] | null, ref (hash of the order number) | null, returnedAt }
  const counts = (o) => o.status === 'counted';

  function spent(orders, p) {
    return round(orders.filter((o) => counts(o) && within(o.at, p)).reduce((s, o) => s + o.total, 0));
  }

  // What's still owed on pay-later plans: every instalment after today.
  function stillToPay(orders, now = Date.now()) {
    const endOfToday = new Date(now);
    endOfToday.setHours(23, 59, 59, 999);
    let amount = 0;
    let plans = 0;
    for (const o of orders) {
      if (!counts(o) || !o.plan) continue;
      const left = o.plan.filter((i) => i.due > endOfToday.getTime());
      if (left.length) {
        plans += 1;
        amount += left.reduce((s, i) => s + i.amount, 0);
      }
    }
    return { amount: round(amount), plans };
  }

  const round = (v) => Math.round(v * 100) / 100;

  // Is this basket over the budget? Monthly budget first, then the per-order cap.
  function over(total, budget, spentSoFar) {
    if (!(total > 0) || !budget) return null;
    if (budget.monthly > 0 && spentSoFar + total > budget.monthly) {
      return { kind: 'monthly', by: round(spentSoFar + total - budget.monthly), left: round(Math.max(0, budget.monthly - spentSoFar)) };
    }
    if (budget.perOrder > 0 && total > budget.perOrder) {
      return { kind: 'perOrder', by: round(total - budget.perOrder), cap: budget.perOrder };
    }
    return null;
  }

  // ---- Shop types (the 30 bundled shops; everything else is "Other") ----------------------------
  const TYPES = {
    Fashion: ['shein.co.uk', 'shein.com', 'asos.com', 'zara.com', 'hm.com', 'boohoo.com', 'prettylittlething.com', 'next.co.uk',
      'primark.com', 'uniqlo.com', 'nike.com', 'jdsports.co.uk', 'selfridges.com', 'marksandspencer.com', 'vinted.co.uk'],
    Marketplace: ['amazon.co.uk', 'ebay.co.uk', 'etsy.com', 'aliexpress.com', 'temu.com'],
    'Home and tech': ['argos.co.uk', 'currys.co.uk', 'johnlewis.com', 'very.co.uk'],
    'Beauty and chemist': ['boots.com', 'sephora.co.uk', 'lookfantastic.com'],
    Takeaway: ['deliveroo.co.uk', 'just-eat.co.uk', 'ubereats.com'],
  };
  // One name per shop: uk.boohoo.com and www.boohoo.com are both boohoo.com, so a checkout on one
  // and a thank-you page on the other belong to the same order.
  function shopOf(hostname) {
    const h = String(hostname || '').toLowerCase().replace(/^(www|m)\./, '');
    for (const shops of Object.values(TYPES)) for (const s of shops) if (h === s || h.endsWith(`.${s}`)) return s;
    return h;
  }

  // One of the 30 big shops in the manifest? (Known UK retailers: no shop check needed there.)
  function bundled(hostname) {
    const h = shopOf(hostname);
    return Object.values(TYPES).some((shops) => shops.includes(h));
  }

  function shopType(host) {
    const h = String(host || '').toLowerCase();
    for (const [type, shops] of Object.entries(TYPES)) if (shops.some((s) => h === s || h.endsWith(`.${s}`))) return type;
    return 'Other';
  }

  // ---- The report ------------------------------------------------------------------------------
  // data: { orders, parked, moments, budget }. Counts what was spent, never what was "saved".
  function report(data, p, now = Date.now()) {
    const orders = data.orders || [];
    const inRange = orders.filter((o) => counts(o) && within(o.at, p));
    const byType = {};
    for (const o of inRange) byType[shopType(o.host)] = round((byType[shopType(o.host)] || 0) + o.total);
    const moments = (data.moments || []).filter((m) => within(m.at, p));
    const parked = (data.parked || []).filter((x) => x.kind === 'park' && within(x.parkedAt, p));
    const back = orders.filter((o) => o.status === 'returned' && o.returnedAt && within(o.returnedAt, p));
    const budget = p.kind === 'month' && data.budget && data.budget.monthly > 0 ? data.budget.monthly : null;
    const total = spent(orders, p);
    return {
      period: p,
      total,
      budget,
      left: budget === null ? null : round(budget - total),
      byType: Object.entries(byType).map(([type, amount]) => ({ type, amount })).sort((a, b) => b.amount - a.amount),
      stillToPay: stillToPay(orders, now),
      overBudget: {
        times: moments.length,
        parked: moments.filter((m) => m.outcome === 'parked').length,
        wentAhead: moments.filter((m) => m.outcome === 'sure').length,
      },
      sleptOn: { baskets: parked.length, letGo: parked.filter((x) => x.status === 'let-go').length },
      sentBack: { orders: back.length, amount: round(back.reduce((s, o) => s + o.total, 0)) },
      orders: orders
        .filter((o) => o.status !== 'not-order' && (within(o.at, p) || (o.returnedAt && within(o.returnedAt, p))))
        .sort((a, b) => b.at - a.at),
    };
  }

  // A short, non-reversible-enough tag for an order number, so a reload doesn't count it twice
  // and the number itself isn't kept. (cyrb53: no crypto.subtle needed, works on any page.)
  function tag(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  TM.ledger = { shopOf, bundled, month, week, within, resets, plan, PLANS, spent, stillToPay, over, shopType, report, tag, clampPayday, SHORT, dayLabel };
})(typeof globalThis !== 'undefined' ? globalThis : this);
