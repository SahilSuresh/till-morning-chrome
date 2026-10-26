// Payments through RevenueCat, the same service as the iPhone app (entitlement "pro"). Plain
// functions over the public settings in config.js, so the service worker and the tests agree.
//
// Buying: the plan page opens RevenueCat's own checkout page (a Web Purchase Link, card handled by
// Stripe) with the random plan ID on the end. Till Morning never sees a card or an email.
// Checking: the service worker asks RevenueCat about that random ID, nothing else, with the public
// key RevenueCat gives web apps (it can read a customer's plan, not change anything).
(function (root) {
  const TM = (root.TM = root.TM || {});
  const API = 'https://api.revenuecat.com/v1/subscribers/';
  const DAY = 24 * 3600 * 1000;

  // Is the founding price still on offer?
  function founding(cfg, now = Date.now()) {
    const f = cfg && cfg.founding;
    if (!f || !f.link || !(f.price > 0)) return null;
    if (f.until && now >= new Date(`${f.until}T23:59:59`).getTime()) return null;
    return { price: f.price, until: f.until || null };
  }

  // RevenueCat's checkout page for this plan, for this random ID.
  function checkoutUrl(cfg, period, userId, now = Date.now()) {
    const link = period === 'founding' ? (founding(cfg, now) && cfg.founding.link) : cfg && cfg.links && cfg.links[period];
    if (!link || !userId) return null;
    return `${String(link).replace(/\/+$/, '')}/${encodeURIComponent(userId)}`;
  }

  // The request that asks whether this ID has paid.
  function statusRequest(cfg, userId) {
    return {
      url: `${API}${encodeURIComponent(userId)}`,
      headers: { Authorization: `Bearer ${cfg.apiKey}`, Accept: 'application/json', 'X-Platform': 'web' },
    };
  }

  const time = (s) => (s ? new Date(s).getTime() : null);

  // RevenueCat's answer, as the plan record's `paid`: { active, period, expiresAt, renewsAt,
  // cancelsAt, manageUrl, checkedAt }. null when this ID has never had the entitlement.
  function parse(cfg, body, now = Date.now()) {
    const sub = body && body.subscriber;
    if (!sub) return null;
    const ent = sub.entitlements && sub.entitlements[cfg.entitlement || 'pro'];
    if (!ent) return null;
    const expiresAt = time(ent.expires_date); // null: never expires
    const product = ent.product_identifier || '';
    const s = (sub.subscriptions && sub.subscriptions[product]) || {};
    const yearly = /year|annual|\b1y\b|p1y|founding/i.test(product);
    const cancelled = !!s.unsubscribe_detected_at;
    const refunded = !!s.refunded_at;
    return {
      active: !refunded && (expiresAt === null || expiresAt > now),
      period: yearly ? 'yearly' : 'monthly',
      product,
      expiresAt,
      renewsAt: !cancelled && expiresAt ? expiresAt : null,
      cancelsAt: cancelled ? expiresAt : null,
      billingIssue: !!s.billing_issues_detected_at,
      manageUrl: sub.management_url || null,
      checkedAt: now,
    };
  }

  // How long a paid plan stays on without a successful check (offline, or RevenueCat down): the
  // renewal can take a day to show, so two days past the paid-up date.
  const GRACE = 2 * DAY;

  TM.payments = { founding, checkoutUrl, statusRequest, parse, GRACE };
})(typeof globalThis !== 'undefined' ? globalThis : this);
