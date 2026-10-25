// Settings that change per release, not per person. Public values only: nothing secret goes here,
// because anyone can read an extension's files.
(function (root) {
  const TM = (root.TM = root.TM || {});
  TM.config = {
    // The payment service that takes subscriptions. null until one is chosen and set up: the plan
    // page then says payments open soon, and nobody can be charged.
    payments: null,
    // Shown on the privacy page and the store listing. Empty until there's a real address.
    supportEmail: '',
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
