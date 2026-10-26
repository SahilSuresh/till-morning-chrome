// Gathers what the scam check reads, the way the accuracy test's crawler did (crawler/capture.js):
// the shop's home page, one product page, the page you're on, and up to 5 policy pages (contact,
// about, returns, delivery, terms...). Other pages are fetched from the same shop, without your
// cookies, and read here; nothing is sent anywhere. The result goes to the service worker, which
// adds the registry date and runs the engine.
(function (root) {
  const TM = (root.TM = root.TM || {});

  // Same patterns as the crawler.
  const PRODUCT_HREF = /\/products?\/[^/?#]+|\/p\/[^/?#]+|\/item\/|\/dp\/|-p-\d+|\/goods\/|\/shop\/[^/?#]+\.html|\.html$/i;
  const POLICY_TEXT = /contact|about|return|refund|shipping|delivery|terms|privacy|imprint|legal|faq|track/i;
  const TIMER = [/\b(\d{1,2})\s*[:h]\s*(\d{2})\s*[:m]\s*(\d{2})\s*s?\b/, /\b(\d{1,2})\s*(?:hours?|hrs?)\s*(\d{1,2})\s*(?:minutes?|mins?)\s*(\d{1,2})\s*(?:seconds?|secs?)/i];
  const FETCH_TIMEOUT = 12000;
  const RENDER_TIMEOUT = 5000;
  const MAX_BYTES = 3 * 1024 * 1024;

  function timerOf(text) {
    const m = text.match(TIMER[0]) || text.match(TIMER[1]);
    return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : null;
  }

  // ---- Text like innerText, for pages that were fetched rather than shown ----------------------
  // A fetched page isn't laid out, so innerText would run every block together. This puts line
  // breaks where a browser would, and leaves out scripts, styles and hidden parts.
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'HEAD', 'IFRAME', 'OBJECT', 'CANVAS', 'SELECT', 'OPTION']);
  const BLOCK = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BODY', 'DD', 'DETAILS', 'DIALOG', 'DIV', 'DL', 'DT', 'FIELDSET',
    'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE',
    'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'THEAD', 'TFOOT', 'TR', 'UL', 'BUTTON', 'LABEL', 'CAPTION', 'LEGEND']);

  function hidden(el) {
    if (el.hasAttribute('hidden')) return true;
    const style = (el.getAttribute('style') || '').replace(/\s+/g, '').toLowerCase();
    return style.includes('display:none') || style.includes('visibility:hidden');
  }

  function textOf(node) {
    const out = [];
    const walk = (n) => {
      if (n.nodeType === 3) {
        out.push(n.nodeValue.replace(/\s+/g, ' '));
        return;
      }
      if (n.nodeType !== 1 || SKIP.has(n.nodeName.toUpperCase()) || hidden(n)) return;
      const tag = n.nodeName.toUpperCase();
      if (tag === 'BR') { out.push('\n'); return; }
      const block = BLOCK.has(tag);
      if (block) out.push('\n');
      for (const c of n.childNodes) walk(c);
      if (tag === 'TD' || tag === 'TH') out.push('\t');
      if (block) out.push('\n');
    };
    walk(node);
    return out.join('').split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
  }

  function absolute(href, base) {
    try { return new URL(href, base).href; } catch (e) { return ''; }
  }

  // Lazy-loaded images keep their address in data-src or srcset until a script runs.
  function imageSrc(img, base) {
    const raw = img.getAttribute('src') || '';
    const lazy = img.getAttribute('data-src') || img.getAttribute('data-srcset') || img.getAttribute('srcset') || '';
    const pick = raw && !raw.startsWith('data:') ? raw : lazy.split(',')[0].trim().split(/\s+/)[0];
    return pick ? absolute(pick, base) : '';
  }

  // A fetched page laid out with the shop's own styles, so its text breaks into lines and leaves out
  // hidden menus the way innerText does on screen. It's drawn off-screen in a frame that can't run
  // scripts. Its own rules let in style sheets only: no pictures, fonts, media or frames are loaded
  // (the privacy page says so). Returns null if that can't be done.
  async function renderedText(doc, url) {
    let frame = null;
    try {
      const copy = doc.cloneNode(true);
      copy.querySelectorAll('script, noscript, iframe, frame, object, embed, meta[http-equiv], base, link[rel~="preload"], link[rel~="prefetch"], link[rel~="modulepreload"]').forEach((e) => e.remove());
      copy.querySelectorAll('img, source, video, audio').forEach((e) => { e.removeAttribute('src'); e.removeAttribute('srcset'); });
      const head = copy.head || copy.documentElement;
      const base = copy.createElement('base');
      base.href = url;
      head.prepend(base);
      const csp = copy.createElement('meta');
      csp.setAttribute('http-equiv', 'Content-Security-Policy');
      csp.setAttribute('content', "default-src 'none'; img-src 'none'; font-src 'none'; media-src 'none'; style-src * 'unsafe-inline'");
      head.prepend(csp);
      // Belt and braces: Chrome can still fetch a background picture from an inline style, so every
      // picture-type property is switched off, last in the page so it wins.
      const noPictures = copy.createElement('style');
      noPictures.textContent = '*, *::before, *::after { background-image: none !important; list-style-image: none !important; border-image: none !important; mask-image: none !important; cursor: auto !important; }';
      (copy.body || copy.documentElement).append(noPictures);
      frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-same-origin');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:1280px;height:900px;border:0;opacity:0;pointer-events:none';
      const loaded = new Promise((r) => { frame.onload = r; setTimeout(r, RENDER_TIMEOUT); });
      frame.srcdoc = `<!doctype html>${copy.documentElement.outerHTML}`;
      (document.body || document.documentElement).appendChild(frame);
      await loaded;
      const body = frame.contentDocument && frame.contentDocument.body;
      return body ? body.innerText || '' : null;
    } catch (e) {
      return null;
    } finally {
      if (frame) frame.remove();
    }
  }

  // One page, in the crawler's shape. `text` is given for the page on screen (and for fetched pages
  // that could be laid out); `shown` says whether doc is the live page.
  function pageFrom(doc, url, kind, text, shown = text !== undefined) {
    const t = text !== undefined && text !== null ? text : textOf(doc.body || doc.documentElement);
    text = shown ? t : undefined;
    const links = [...doc.querySelectorAll('a[href]')].slice(0, 800).map((a) => ({
      href: a.getAttribute('href') || '',
      abs: absolute(a.getAttribute('href') || '', url),
      text: ((text !== undefined ? a.innerText : textOf(a)) || a.getAttribute('aria-label') || a.title || '').trim().slice(0, 80),
    }));
    const images = [...doc.querySelectorAll('img')].slice(0, 200).map((i) => ({
      src: text !== undefined ? i.currentSrc || i.src || '' : imageSrc(i, url),
      alt: (i.getAttribute('alt') || '').slice(0, 120),
    }));
    return { kind, url, title: (doc.title || '').trim(), text: t.slice(0, 60000), links, images, timer: timerOf(t) };
  }

  // The page on screen, as the browser shows it.
  function livePage(kind) {
    return pageFrom(document, location.href, kind, document.body ? document.body.innerText || '' : '');
  }

  async function fetchPage(url, kind) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
    try {
      const res = await fetch(url, { credentials: 'omit', redirect: 'follow', signal: ctrl.signal, headers: { accept: 'text/html' } });
      if (!res.ok || !/html/i.test(res.headers.get('content-type') || '')) return null;
      const html = (await res.text()).slice(0, MAX_BYTES);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const final = res.url || url;
      // Some themes keep the page hidden until their scripts run; if laying it out lost most of
      // the words, read it unlaid instead.
      let text = await renderedText(doc, final);
      const plain = textOf(doc.body || doc.documentElement);
      if (text === null || (plain.length > 1500 && text.length < plain.length * 0.5)) text = plain;
      return pageFrom(doc, final, kind, text, false);
    } catch (e) {
      return null;
    } finally {
      clearTimeout(t);
    }
  }

  const KIND_OF_PATH = (url) => {
    const u = new URL(url);
    if (u.pathname === '/' || u.pathname === '') return 'home';
    if (TM.reader && TM.reader.CHECKOUT_PATH.test(u.pathname + u.search)) return 'checkout';
    if (PRODUCT_HREF.test(u.href)) return 'product';
    return 'policy';
  };

  // Home first (the engine reads the first page as the home page), then product, the page you're
  // on, then policy pages: the crawler's order.
  async function build({ kind } = {}) {
    const { registrableDomain } = TM.scam;
    const here = kind || KIND_OF_PATH(location.href);
    const site = registrableDomain(location.hostname);
    const sameSite = (href) => { try { return registrableDomain(new URL(href).hostname) === site; } catch (e) { return false; } };
    const live = livePage(here);

    const fetchedHome = here === 'home' ? null : await fetchPage(`${location.origin}/`, 'home');
    // A shop whose / redirects to the page you're on (say /uk/home): that page is the home page.
    const same = (a, b) => a.split('#')[0].replace(/\/$/, '') === b.split('#')[0].replace(/\/$/, '');
    const liveIsHome = here === 'home' || (fetchedHome && same(fetchedHome.url, location.href));
    if (liveIsHome) live.kind = 'home';
    const home = liveIsHome ? live : fetchedHome || null;
    const from = home || live;
    const pages = [];
    if (home) pages.push(home);

    let product = here === 'product' ? live : null;
    if (!product) {
      const link = from.links.find((l) => sameSite(l.abs) && PRODUCT_HREF.test(l.abs) && !/collections?\/?$/.test(l.abs));
      if (link) product = await fetchPage(link.abs, 'product');
    }
    if (product) pages.push(product);
    if (!liveIsHome && here !== 'product') pages.push(live);

    const seen = new Set([location.href.split('#')[0]]);
    const wanted = [];
    for (const l of from.links) {
      if (wanted.length >= 5) break;
      if (!POLICY_TEXT.test(`${l.text} ${l.href}`) || !sameSite(l.abs)) continue;
      const key = l.abs.split('#')[0];
      if (seen.has(key)) continue;
      seen.add(key);
      wanted.push(key);
    }
    const policies = await Promise.all(wanted.map((u) => fetchPage(u, 'policy')));
    pages.push(...policies.filter(Boolean));

    return {
      url: location.href,
      host: location.hostname,
      domain: site,
      capturedAt: new Date().toISOString(),
      pages,
      timer: null,
      rdap: null,
      gathered: { fetched: (here === 'home' ? 0 : 1) + (product && here !== 'product' ? 1 : 0) + wanted.length, read: pages.length },
    };
  }

  TM.snapshot = { build, textOf, pageFrom, timerOf, PRODUCT_HREF, POLICY_TEXT };
})(typeof globalThis !== 'undefined' ? globalThis : this);
