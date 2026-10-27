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

  // ---- Take one out to fit -------------------------------------------------------------------------
  // lines: [{ name, price, qty }], price being the line's total. The one thing to take out is the
  // cheapest single item (one of a line's quantity) that covers what's over. null when no one thing
  // does, or taking it out would leave the basket empty.
  function fit(lines, by) {
    if (!(by > 0) || !Array.isArray(lines)) return null;
    const units = lines.reduce((n, l) => n + (l.qty || 1), 0);
    if (units < 2) return null;
    let best = null;
    lines.forEach((l, index) => {
      const qty = l.qty || 1;
      const each = round(l.price / qty);
      if (each >= by && (!best || each < best.each)) best = { index, name: l.name, each, qty, under: round(each - by) };
    });
    return best;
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

  // ---- No-buy month -------------------------------------------------------------------------------
  // The person picks which shop types are paused; the rest (food, bills, the chemist if they leave
  // it on) go through as usual. A month runs from its start day to the same day a month later, so
  // starting on the 1st makes it a calendar month: "No-buy January".
  const NOBUY_TYPES = ['Fashion', 'Beauty and chemist', 'Home and tech', 'Marketplace', 'Takeaway', 'Other'];
  const LONG = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]}`; // "1 February"

  function noBuyPeriod(start) {
    const s = new Date(start);
    s.setHours(0, 0, 0, 0);
    const e = new Date(s.getFullYear(), s.getMonth() + 1, 1);
    e.setDate(Math.min(s.getDate(), new Date(e.getFullYear(), e.getMonth() + 1, 0).getDate()));
    return { from: s.getTime(), to: e.getTime() };
  }

  // Where a no-buy month stands: null (none, or over), 'soon' (starts later), or 'on' with the day.
  function noBuy(nb, now = Date.now()) {
    if (!nb || !(nb.from > 0) || !(nb.to > nb.from) || !Array.isArray(nb.types) || !nb.types.length || now >= nb.to) return null;
    const from = new Date(nb.from);
    const to = new Date(nb.to);
    const calendar = from.getDate() === 1;
    const noon = (t) => { const d = new Date(t); d.setHours(12, 0, 0, 0); return d.getTime(); };
    const of = Math.round((noon(nb.to) - noon(nb.from)) / DAY);
    const base = {
      name: calendar ? `No-buy ${MONTH(from)}` : 'No-buy month',
      from: nb.from, to: nb.to, of, types: nb.types.filter((t) => NOBUY_TYPES.includes(t)),
      until: LONG(to), later: calendar ? MONTH(to) : SHORT(to),
    };
    if (now < nb.from) return { ...base, state: 'soon', starts: LONG(from) };
    return { ...base, state: 'on', day: Math.round((noon(now) - noon(nb.from)) / DAY) + 1 };
  }

  // Is this shop's type paused right now? Returns the type, or null.
  function paused(nb, host, now = Date.now()) {
    const st = noBuy(nb, now);
    if (!st || st.state !== 'on') return null;
    const type = shopType(host);
    return st.types.includes(type) ? type : null;
  }

  // ---- The report ------------------------------------------------------------------------------
  // data: { orders, parked, moments, budget }. Counts what was spent, never what was "saved".
  function report(data, p, now = Date.now()) {
    const orders = data.orders || [];
    const inRange = orders.filter((o) => counts(o) && within(o.at, p));
    const byType = {};
    for (const o of inRange) byType[shopType(o.host)] = round((byType[shopType(o.host)] || 0) + o.total);
    const inPeriod = (data.moments || []).filter((m) => within(m.at, p));
    // Moments without a kind are over-budget checks (kept that way since 0.2).
    const moments = inPeriod.filter((m) => !m.kind || m.kind === 'over');
    const noBuyMoments = inPeriod.filter((m) => m.kind === 'nobuy');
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
        tookOneOut: moments.filter((m) => m.outcome === 'fit').length,
      },
      noBuy: {
        saved: noBuyMoments.filter((m) => m.outcome === 'saved').length,
        essential: noBuyMoments.filter((m) => m.outcome === 'essential').length,
      },
      sleptOn: { baskets: parked.length, letGo: parked.filter((x) => x.status === 'let-go').length },
      sentBack: { orders: back.length, amount: round(back.reduce((s, o) => s + o.total, 0)) },
      orders: orders
        .filter((o) => o.status !== 'not-order' && (within(o.at, p) || (o.returnedAt && within(o.returnedAt, p))))
        .sort((a, b) => b.at - a.at),
      // What's left a day till it resets, how it compares with last time, the top shops, and the
      // next pay-later payment.
      pace: budget !== null && total < budget && now < p.end.getTime() ? perDay(budget - total, p, now) : null,
      vs: lastTime(orders, p, now),
      top: topShops(orders, p, 3),
      nextDue: nextDue(orders, now),
    };
  }

  // ---- Help at checkout and on the Spending page ------------------------------------------------------
  // Plain facts from the person's own log. Never what was "saved", never a telling-off.
  const gbp = (v) => (Number.isInteger(v) ? `£${v.toLocaleString('en-GB')}` : `£${Number(v).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
  const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  // "today", "yesterday", "3 days ago".
  function ago(t, now = Date.now()) {
    const n = Math.round((startOfDay(now) - startOfDay(t)) / DAY);
    return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`;
  }

  // Days left in the period, counting today: on Fri 23 Oct, with the month resetting on Wed 28 Oct, 5.
  function daysLeft(p, now = Date.now()) {
    return Math.max(1, Math.round((p.end.getTime() - startOfDay(now).getTime()) / DAY));
  }

  // What's left, spread over the days till it resets: { days, each }.
  function perDay(left, p, now = Date.now()) {
    const days = daysLeft(p, now);
    return { days, each: round(Math.max(0, left) / days) };
  }

  // The period before this one: last week, or last budget month.
  function previous(p) {
    const before = new Date(p.start.getTime() - 1);
    return p.kind === 'week' ? week(before) : month(before, p.payday);
  }

  // Spent by this point in the last period: { name, then, diff }. null when the log has nothing from
  // then (a first month says nothing, rather than "£300 more than September").
  function lastTime(orders, p, now = Date.now()) {
    const prev = previous(p);
    if (!orders.some((o) => o.status !== 'not-order' && within(o.at, prev))) return null;
    const cut = Math.min(prev.end.getTime(), prev.start.getTime() + Math.max(0, now - p.start.getTime()));
    const then = round(orders.filter((o) => counts(o) && o.at >= prev.start.getTime() && o.at < cut).reduce((s, o) => s + o.total, 0));
    const sofar = round(orders.filter((o) => counts(o) && within(o.at, p) && o.at <= now).reduce((s, o) => s + o.total, 0));
    return { name: p.kind === 'week' ? 'last week' : prev.name, then, diff: round(sofar - then) };
  }

  // "£40.00 less than at this point in September", "about the same as at this point last week".
  function lastTimeText(v) {
    if (!v) return '';
    const when = v.name === 'last week' ? 'at this point last week' : `at this point in ${v.name}`;
    if (Math.abs(v.diff) < 1) return `about the same as ${when}`;
    return `${gbp(Math.abs(v.diff))} ${v.diff > 0 ? 'more' : 'less'} than ${when}`;
  }

  // Where the money went, by shop: [{ shop, amount, orders }], biggest first.
  function topShops(orders, p, n = 3) {
    const by = {};
    for (const o of orders) {
      if (!counts(o) || !within(o.at, p)) continue;
      const key = shopOf(o.host);
      if (!by[key]) by[key] = { shop: bundled(o.host) ? key : String(o.host || '').replace(/^(www|m)\./i, ''), amount: 0, orders: 0 };
      by[key].amount = round(by[key].amount + o.total);
      by[key].orders += 1;
    }
    return Object.values(by).sort((a, b) => b.amount - a.amount || b.orders - a.orders).slice(0, n);
  }

  // The next pay-later payment after today: { amount, due, plans }. Payments due the same day add up.
  function nextDue(orders, now = Date.now()) {
    const end = new Date(now);
    end.setHours(23, 59, 59, 999);
    const all = [];
    for (const o of orders) if (counts(o) && o.plan) for (const i of o.plan) if (i.due > end.getTime()) all.push(i);
    if (!all.length) return null;
    const first = Math.min(...all.map((i) => i.due));
    const day = startOfDay(first).getTime();
    const same = all.filter((i) => startOfDay(i.due).getTime() === day);
    return { amount: round(same.reduce((s, i) => s + i.amount, 0)), due: first, plans: same.length };
  }

  // The few facts worth seeing before paying, from the person's own log: [{ key, icon, text, sub }],
  // at most four. `over` leaves the budget out (the over-budget card already shows it).
  function checkoutFacts({ orders = [], parked = [], budget = null } = {}, host, price, now = Date.now(), { over = false } = {}) {
    const shop = shopOf(host);
    const p = month(new Date(now), budget && budget.payday);
    const facts = [];

    // Baskets parked at this shop before, and how they went.
    const slept = parked.filter((x) => x.kind === 'park' && shopOf(x.host) === shop && (x.status === 'let-go' || x.status === 'opened'));
    const letGo = slept.filter((x) => x.status === 'let-go').length;
    if (letGo) {
      const text = letGo === slept.length
        ? (letGo === 1 ? 'You let go the last basket you parked here' : letGo === 2 ? 'You let go both baskets you parked here' : `You let go all ${letGo} baskets you parked here`)
        : `You let go ${letGo} of the ${slept.length} baskets you parked here`;
      facts.push({ key: 'slept', icon: '🌙', text, sub: 'once you’d slept on it' });
    }

    // This shop this month.
    const here = orders.filter((o) => o.status !== 'not-order' && shopOf(o.host) === shop);
    const thisMonth = here.filter((o) => counts(o) && within(o.at, p));
    if (thisMonth.length) {
      const amount = round(thisMonth.reduce((s, o) => s + o.total, 0));
      const last = Math.max(...thisMonth.map((o) => o.at));
      facts.push({ key: 'shop', icon: '🛍️', text: `Your ${ordinal(thisMonth.length + 1)} order here in ${p.name}`, sub: `${gbp(amount)} at ${shop} so far, the last one ${ago(last, now)}` });
    }

    // The month: what's left a day, or what it comes to.
    const sofar = spent(orders, p);
    if (!over && budget && budget.monthly > 0) {
      const after = round(budget.monthly - sofar - (price > 0 ? price : 0));
      if (after >= 0) {
        const { days, each } = perDay(after, p, now);
        facts.push({
          key: 'budget', icon: '💷',
          text: `${price > 0 ? 'After this' : 'Left'}: ${gbp(after)} for ${days === 1 ? 'today' : `${days} days`}`,
          sub: days === 1 ? resets(p) : `about ${gbp(each)} a day till ${dayLabel(p.end)}`,
        });
      }
    } else if (!over && price > 0 && sofar > 0) {
      const vs = lastTime(orders, p, now);
      facts.push({ key: 'month', icon: '💷', text: `With this, ${p.name} comes to ${gbp(round(sofar + price))}`, sub: vs ? `so far ${lastTimeText(vs)}` : `${gbp(sofar)} so far` });
    }

    // Money already promised to pay-later plans.
    const owed = stillToPay(orders, now);
    if (owed.amount > 0) {
      const next = nextDue(orders, now);
      facts.push({ key: 'later', icon: '🗓️', text: `You still owe ${gbp(owed.amount)} on pay-later`, sub: next ? `next ${gbp(next.amount)} on ${dayLabel(next.due)}` : plural(owed.plans, 'plan') });
    }

    // Sent back before.
    const back = here.filter((o) => o.status === 'returned').length;
    if (back && here.length >= 2) {
      facts.push({ key: 'returns', icon: '📦', text: `You sent back ${back} of your ${here.length} orders from ${shop}`, sub: shopType(shop) === 'Fashion' ? 'worth a second look at the sizes' : '' });
    }
    return facts.slice(0, 4);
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

  TM.ledger = {
    shopOf, bundled, month, week, within, resets, plan, PLANS, spent, stillToPay, over, fit, shopType, report, tag, clampPayday, SHORT, LONG, dayLabel,
    NOBUY_TYPES, noBuyPeriod, noBuy, paused, MONTH,
    ago, daysLeft, perDay, previous, lastTime, lastTimeText, topShops, nextDue, checkoutFacts, ordinal,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
