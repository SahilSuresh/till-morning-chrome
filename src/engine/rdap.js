// When was this web address registered, and through which registrar? Asked of the registry that
// runs the address's ending, over RDAP, the same lookup the accuracy test used (crawler/rdap.js).
// This is the only request Till Morning makes to anyone other than the shop, and it carries only
// the shop's domain. Answers are kept for 30 days, so a shop is looked up at most once a month.
(function (root) {
  const TM = (root.TM = root.TM || {});
  const BOOTSTRAP = 'https://data.iana.org/rdap/dns.json';
  const KEEP = 30 * 24 * 3600 * 1000;
  const TIMEOUT = 5000;

  const get = async (key) => (await chrome.storage.local.get(key))[key];
  const set = (key, value) => chrome.storage.local.set({ [key]: value });

  async function timed(url, init = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT);
    try {
      return await fetch(url, { ...init, signal: ctrl.signal, credentials: 'omit', cache: 'no-store' });
    } finally {
      clearTimeout(t);
    }
  }

  // IANA's list of which registry serves which ending (it names no shop). Kept for 30 days.
  async function servers(now) {
    const saved = await get('rdapBootstrap');
    if (saved && now - saved.at < KEEP) return saved.map;
    const res = await timed(BOOTSTRAP);
    if (!res.ok) throw new Error(`bootstrap ${res.status}`);
    const data = await res.json();
    const map = {};
    for (const [tlds, urls] of data.services) for (const t of tlds) map[t.toLowerCase()] = urls[0];
    await set('rdapBootstrap', { at: now, map });
    return map;
  }

  // Pure: the registration event and registrar from an RDAP answer.
  function parse(data, server) {
    const ev = (data.events || []).find((e) => /registration/i.test(e.eventAction));
    const reg = (data.entities || []).find((e) => (e.roles || []).includes('registrar'));
    let registrar = null;
    if (reg && Array.isArray(reg.vcardArray) && Array.isArray(reg.vcardArray[1])) {
      const fn = reg.vcardArray[1].find((f) => f[0] === 'fn');
      registrar = fn ? String(fn[3]) : null;
    }
    return { registered: ev ? ev.eventDate : null, registrar, server, error: ev ? undefined : 'no registration event' };
  }

  async function lookup(domain, now = Date.now()) {
    const cache = (await get('rdapCache')) || {};
    const hit = cache[domain];
    if (hit && hit.registered && now - hit.at < KEEP) return hit;
    let out;
    try {
      const map = await servers(now);
      let base = map[domain.split('.').pop()];
      if (!base) return { registered: null, error: 'no RDAP server for this ending' };
      if (!base.endsWith('/')) base += '/';
      const res = await timed(`${base}domain/${encodeURIComponent(domain)}`, { headers: { accept: 'application/rdap+json' } });
      out = res.ok ? parse(await res.json(), new URL(base).host) : { registered: null, error: `RDAP ${res.status}` };
    } catch (e) {
      out = { registered: null, error: String(e && e.name === 'AbortError' ? 'timeout' : e) };
    }
    // Keep good answers; keep failures briefly (an hour) so a down registry isn't asked on every page.
    const keep = { ...out, at: out.registered ? now : now - KEEP + 3600 * 1000 };
    const names = Object.keys(cache);
    if (names.length > 2000) delete cache[names[0]];
    cache[domain] = keep;
    await set('rdapCache', cache);
    return keep;
  }

  TM.rdap = { lookup, parse };
})(typeof globalThis !== 'undefined' ? globalThis : this);
