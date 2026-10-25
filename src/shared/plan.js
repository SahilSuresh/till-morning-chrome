// The free week and the plan, as plain functions over the stored plan record, so the service
// worker, the pages and the tests agree on who has what.
//
// Free for everyone, always: the scam check at checkout, "Is this legit?" and the how-to-check page.
// The plan (after a 7-day free week that needs no card): the pause, park till morning, night lock,
// the budget and over-budget check, counted orders and the spending report.
// When the free week or a plan ends, those switch off straight away and nothing is deleted.
//
// Plan record, in chrome.storage.local under "plan":
//   { trialStart, userId, paid: null | { active, period: 'monthly'|'yearly', renewsAt, cancelsAt, checkedAt } }
(function (root) {
  const TM = (root.TM = root.TM || {});
  const DAY = 24 * 3600 * 1000;
  const TRIAL_DAYS = 7;
  const PRICES = { monthly: 3.99, yearly: 24.99 };
  // Reminders: 2 days before the free week ends (day 5, as in the iPhone app), and 7 days before a
  // yearly plan renews.
  const TRIAL_REMIND_BEFORE = 2 * DAY;
  const RENEW_REMIND_BEFORE = 7 * DAY;

  function status(rec, now = Date.now()) {
    const r = rec || {};
    if (r.paid && r.paid.active) {
      return { kind: 'paid', unlocked: true, period: r.paid.period || null, renewsAt: r.paid.renewsAt || null, cancelsAt: r.paid.cancelsAt || null };
    }
    // No record yet (it's written when the extension is installed): don't lock anyone out over that.
    if (!(r.trialStart > 0)) return { kind: 'trial', unlocked: true, day: 1, of: TRIAL_DAYS, endsAt: now + TRIAL_DAYS * DAY };
    const endsAt = r.trialStart + TRIAL_DAYS * DAY;
    if (now < endsAt) {
      return { kind: 'trial', unlocked: true, day: Math.max(1, Math.floor((now - r.trialStart) / DAY) + 1), of: TRIAL_DAYS, endsAt };
    }
    return { kind: 'ended', unlocked: false, endedAt: r.paid ? (r.paid.cancelsAt || r.paid.renewsAt || endsAt) : endsAt, hadPlan: !!r.paid };
  }

  // The alarms the service worker keeps, by name. Past times are left out.
  function reminders(rec, now = Date.now()) {
    const r = rec || {};
    const out = [];
    if (r.trialStart > 0 && !(r.paid && r.paid.active)) {
      const endsAt = r.trialStart + TRIAL_DAYS * DAY;
      out.push({ name: 'plan:trial-remind', when: endsAt - TRIAL_REMIND_BEFORE });
      out.push({ name: 'plan:trial-end', when: endsAt });
    }
    if (r.paid && r.paid.active && r.paid.period === 'yearly' && r.paid.renewsAt && !r.paid.cancelsAt) {
      out.push({ name: 'plan:renew', when: r.paid.renewsAt - RENEW_REMIND_BEFORE });
    }
    return out.filter((x) => x.when > now);
  }

  // "about £2.08 a month"
  const perMonth = (yearly) => Math.floor((yearly / 12) * 100) / 100;

  TM.plan = { TRIAL_DAYS, PRICES, status, reminders, perMonth, DAY };
})(typeof globalThis !== 'undefined' ? globalThis : this);
