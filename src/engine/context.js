// The scam check's bundled lists, built the same way as the accuracy test's loader
// (engine/v1/load.js): brands, prices, known retailers, wording templates and the Tranco top
// 100,000 sites. contextFrom() is pure so the tests can prove it matches; load() reads the files
// shipped in the extension once per service-worker start.
(function (root) {
  const TM = (root.TM = root.TM || {});

  function topSites(csv, limit = 100000) {
    const map = new Map();
    for (const line of String(csv).split('\n')) {
      const [rank, domain] = line.trim().split(',');
      if (!domain) continue;
      const r = parseInt(rank, 10);
      if (r > limit) break;
      map.set(domain.toLowerCase(), r);
    }
    return map;
  }

  function contextFrom({ brands, prices, knownRetailers, templates, tranco }, options = {}) {
    return {
      brands,
      prices: prices.items,
      knownRetailers: knownRetailers.domains,
      templates: templates.items,
      topSites: topSites(tranco, options.topLimit),
      ...options,
    };
  }

  let loading = null;
  function load() {
    if (!loading) {
      const file = (f) => fetch(chrome.runtime.getURL(`src/engine/data/${f}`));
      loading = Promise.all([
        file('brands.json').then((r) => r.json()),
        file('prices.json').then((r) => r.json()),
        file('known-retailers.json').then((r) => r.json()),
        file('templates.json').then((r) => r.json()),
        file('tranco.csv').then((r) => r.text()),
      ]).then(([brands, prices, knownRetailers, templates, tranco]) => contextFrom({ brands, prices, knownRetailers, templates, tranco }));
      loading.catch(() => { loading = null; });
    }
    return loading;
  }

  TM.scamContext = { contextFrom, topSites, load };
})(typeof globalThis !== 'undefined' ? globalThis : this);
