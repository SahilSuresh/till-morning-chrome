// Settings that change per release, not per person. Public values only: nothing secret goes here,
// because anyone can read an extension's files.
(function (root) {
  const TM = (root.TM = root.TM || {});
  TM.config = {
    // Subscriptions, through RevenueCat (as the iPhone app). null until it's set up and switched on:
    // the plan page then says payments open soon, and nobody can be charged. When it's on:
    //   payments: {
    //     apiKey: 'rcb_…',            // RevenueCat's public key for web (reads a plan, can't change one)
    //     entitlement: 'pro',          // the same entitlement as the iPhone app
    //     links: {                     // RevenueCat Web Purchase Links, without the ID on the end
    //       monthly: 'https://pay.rev.cat/…',
    //       yearly: 'https://pay.rev.cat/…',
    //     },
    //     founding: { link: 'https://pay.rev.cat/…', price: 14.99, then: 24.99, until: '2027-01-31' }, // or null
    //   },
    payments: {
      // TEST MODE: RevenueCat sandbox key and links (Stripe test cards only). Swap for the live rcb_
      // key and links before publishing.
      apiKey: 'rcb_sb_YudMaQtFCmSUelHcQTVkbZqRA',
      entitlement: 'pro',
      links: {
        monthly: 'https://pay.rev.cat/sandbox/vvowfjxjldzbhdju/',
        yearly: 'https://pay.rev.cat/sandbox/eyvdtslldidoosly/',
      },
      founding: null,
    },
    // Shown on the privacy page and the store listing. Empty until there's a real address.
    supportEmail: 'hello@tillmorning.co.uk',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
