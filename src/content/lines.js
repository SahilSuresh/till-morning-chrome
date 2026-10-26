// "Take one out to fit": reads the lines of the basket shown on a checkout or basket page (each
// thing's name, price and quantity, and where it sits on the page), on this computer only. Used on
// the 30 big shops in the manifest. It never changes the basket: the highlight is Till Morning's
// own outline, drawn on top of the shop's page, and the shopper takes the item out themselves.
(function (root) {
  const TM = (root.TM = root.TM || {});
  const { amounts } = TM.reader;

  const MONEY = /(?:£|GBP\s?|\$|€)\s?\d[\d,]*(?:\.\d{1,2})?/g;
  const MIN_IMG = 32; // thumbnails; icons and payment logos are smaller
  // Text next to a price that says it isn't the price you pay for the line.
  const NOT_PRICE = /save|saving|\boff\b|\bwas\b|rrp|discount|points|per (kg|100|litre|unit)|from\b/i;
  // Lines of a basket summary that aren't things you bought.
  const SUMMARY = /^(sub-?total|total|delivery|postage|shipping|vat|tax|discount|promo|voucher|gift card|you save|savings|order total|estimated)/i;
  // Words in a line that aren't its name.
  // A name can start with a number ("0-18mths | Cable Knit Jumper", "2 Pack Claws"); a count can't.
  const NOT_NAME = /^(remove|delete|edit|change|save for later|move to|add to|wishlist|qty|quantity|size|colou?r|in stock|only \d|free|each|delivery|returns?|sold by|dispatched|arrives|£|\d+\s*(items?\b|x\b|×)|\d[\d\s.,]*$)/i;

  // A tile that offers to add something isn't in the basket ("You might also like").
  const OFFER = /add to (bag|basket|cart|trolley)|quick (add|view|shop)|you (might|may) also like/i;
  // Signs that a line is in the basket: a way to remove it or change how many.
  const IN_BASKET = /remove|delete|\bqty\b|quantity|save for later|move to (wishlist|saved)/i;

  const ours = (el) => !!el.closest('[data-till-morning], [data-till-morning-fit]');
  const shown = (el) => (el.checkVisibility ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : el.getClientRects().length > 0);
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim();

  function struck(el) {
    for (let a = el, i = 0; a && i < 4; a = a.parentElement, i++) {
      if (/^(S|DEL|STRIKE)$/.test(a.tagName)) return true;
      if (/line-through/.test(getComputedStyle(a).textDecorationLine || '')) return true;
    }
    return false;
  }

  // Every price on the page, as the element that holds it. A price split over spans
  // ("£", "12", ".00") is read from the smallest element that holds all of it.
  function prices(doc) {
    const out = new Map();
    const walk = doc.createTreeWalker(doc.body || doc.documentElement, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!/\d/.test(t.data)) continue;
      let el = t.parentElement;
      if (!el || /^(SCRIPT|STYLE|NOSCRIPT|SELECT|OPTION|TEXTAREA)$/.test(el.tagName) || ours(el)) continue;
      for (let i = 0; i < 3 && el && !amounts(clean(el.textContent)).length; i++) {
        if (clean(el.parentElement && el.parentElement.textContent).length > 24) { el = null; break; }
        el = el.parentElement;
      }
      if (!el || out.has(el)) continue;
      const text = clean(el.textContent);
      const vals = amounts(text);
      if (!vals.length || text.length > 40 || !shown(el)) continue;
      out.set(el, { el, value: vals[vals.length - 1], struck: struck(el), skip: NOT_PRICE.test(text) });
    }
    return [...out.values()];
  }

  function images(doc) {
    return [...doc.querySelectorAll('img, picture')].filter((im) => {
      if (im.tagName === 'IMG' && im.closest('picture')) return false;
      if (ours(im) || !shown(im)) return false;
      const r = im.getBoundingClientRect();
      return r.width >= MIN_IMG && r.height >= MIN_IMG;
    });
  }

  function qtyOf(el, text) {
    for (const s of el.querySelectorAll('select')) {
      const v = clean(s.selectedOptions && s.selectedOptions[0] ? s.selectedOptions[0].textContent : s.value);
      if (/^\d{1,2}$/.test(v)) return Number(v);
    }
    const input = el.querySelector('input[type="number"], input[name*="qty" i], input[name*="quantity" i]');
    if (input && /^\d{1,2}$/.test(input.value)) return Number(input.value);
    // A count on its own: Shopify's badge on the picture, or a table's quantity cell.
    for (const b of el.querySelectorAll('[class*="qty" i], [class*="quantity" i], [class*="badge" i], td')) {
      const v = clean(b.textContent);
      if (/^\d{1,2}$/.test(v) && Number(v) > 0) return Number(v);
    }
    const m = text.match(/\b(?:qty|quantity)\s*:?\s*(\d{1,2})\b/i) || text.match(/(?:^|\s)(\d{1,2})\s*[x×](?:\s|$)/i) || text.match(/(?:^|\s)[x×]\s*(\d{1,2})\b/i);
    return m ? Number(m[1]) : 1;
  }

  const words = (t) => new Set(String(t).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));

  function nameOf(el) {
    const ok = (t) => t.length >= 3 && /[a-z]{3}/i.test(t) && !amounts(t).length && !NOT_NAME.test(t);
    const texts = (els) => els.map((e) => clean(e.innerText)).filter(ok);
    // Text the shop marks as the brand ("MIMI & LULA" at Selfridges) is never the name.
    const brands = new Set(texts([...el.querySelectorAll('[class*="brand" i], [data-testid*="brand" i], [data-test-id*="brand" i]')]));
    const notBrand = (t) => !brands.has(t);
    const links = texts([...el.querySelectorAll('a[href]')]).filter(notBrand).sort((a, b) => b.length - a.length);
    const heads = texts([...el.querySelectorAll('h1, h2, h3, h4, h5, [class*="name" i], [class*="title" i], [data-testid*="name" i], [data-testid*="title" i], [data-test-id*="title" i]')]).filter(notBrand);
    // A row with no link or heading: its text without the prices ("Satin midi dress £31.01").
    const rows = String(el.innerText || '').split('\n').map((t) => clean(t.replace(MONEY, ' '))).filter(ok);
    const first = links[0] || heads[0] || rows.find(notBrand) || rows[0];
    if (!first) return null;
    // A brand on a line of its own ("boohoo") isn't the name either. The picture's alt text and the
    // product link say which words are: the text that shares most of them wins.
    const hint = words([...el.querySelectorAll('img[alt]')].map((im) => im.alt).join(' ') + ' ' +
      [...el.querySelectorAll('a[href]')].map((a) => { try { return decodeURIComponent(a.pathname); } catch (e) { return a.pathname; } }).join(' '));
    const score = (t) => [...words(t)].filter((w) => hint.has(w)).length;
    let best = first;
    for (const t of [...links, ...heads, ...rows.filter(notBrand)]) if (score(t) > score(best)) best = t;
    return best.slice(0, 80);
  }

  // The price of one line: the last price that isn't struck through or a saving. With a quantity
  // and two prices where one is that many times the other, it's the bigger one (the line's total).
  function lineOf(el, ps) {
    const text = clean(el.innerText);
    if (SUMMARY.test(text) || OFFER.test(text)) return null;
    let own = ps.filter((p) => !p.struck && !p.skip);
    if (!own.length) return null;
    const qty = qtyOf(el, text);
    const vals = own.map((p) => p.value);
    const hi = Math.max(...vals);
    const lo = Math.min(...vals);
    const value = qty > 1 && vals.length > 1 && Math.abs(hi - lo * qty) < 0.02 ? hi : own[own.length - 1].value;
    const name = nameOf(el);
    const sure = IN_BASKET.test(text) || !!el.querySelector('select, input[type="number"]');
    return name ? { el, name, value, qty, sure } : null;
  }

  // Where a basket's lines sit together: the nearest container with more than one child.
  function groupKey(el) {
    let a = el.parentElement;
    for (let i = 0; a && i < 5 && a.childElementCount < 2; i++) a = a.parentElement;
    return a;
  }

  // When each line has a wrapper of its own (boohoo, Selfridges, M&S), the lines meet higher up:
  // the nearest box that also holds another line.
  function sharedKey(el, all) {
    let a = el.parentElement;
    for (let i = 0; a && i < 8; i++, a = a.parentElement) if (all.some((o) => o.el !== el && a.contains(o.el))) return a;
    return groupKey(el);
  }

  // Lines from thumbnails: walk up from each picture to the first box that also holds a price,
  // as long as that box holds no other picture. Rows of a table or list without pictures are
  // read the same way from their prices.
  function candidates(doc) {
    const ps = prices(doc);
    const imgs = images(doc);
    const found = new Map();
    for (const im of imgs) {
      let a = im.parentElement;
      for (let i = 0; a && i < 10 && a !== doc.body; i++, a = a.parentElement) {
        if (imgs.some((o) => o !== im && a.contains(o))) break;
        const inside = ps.filter((p) => a.contains(p.el));
        if (inside.length) {
          if (!found.has(a)) found.set(a, inside);
          break;
        }
      }
    }
    if (found.size < 2) {
      // No pictures: table rows and list items holding exactly one price you'd pay.
      for (const row of doc.querySelectorAll('tr, li, [role="row"], [role="listitem"]')) {
        if (ours(row) || !shown(row)) continue;
        const inside = ps.filter((p) => row.contains(p.el));
        if (inside.filter((p) => !p.struck && !p.skip).length === 1 && clean(row.innerText).length < 300 && !found.has(row)) found.set(row, inside);
      }
    }
    // Keep the innermost box when two hold the same prices.
    const boxes = [...found.keys()];
    return boxes
      .filter((b) => !boxes.some((o) => o !== b && b.contains(o)))
      .map((b) => lineOf(b, found.get(b)))
      .filter(Boolean);
  }

  // The basket's lines, if they can be read with confidence: the group of lines that adds up to
  // the checkout total (allowing for delivery and discounts), and agrees with the item count when
  // the page gives one. Anything else (a "You might also like" row, a half-read basket) gives null.
  function read(doc = document, { total = null, items = null } = {}) {
    const all = candidates(doc);
    return pick(all, groupKey, total, items) || pick(all, (el) => sharedKey(el, all), total, items);
  }

  function pick(all, keyOf, total, items) {
    const groups = new Map();
    for (const l of all) {
      const k = keyOf(l.el);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(l);
    }
    // Lines with a Remove button or a quantity are certainly in the basket: when any group has
    // them, only those groups count.
    const sureOf = (lines) => lines.filter((l) => l.sure).length * 2 >= lines.length;
    const anySure = [...groups.values()].some(sureOf);
    let best = null;
    for (const lines of groups.values()) {
      if (lines.length > 40 || (anySure && !sureOf(lines))) continue;
      // Each price is the line's total; if that doesn't add up, try each price as one item's.
      for (const each of [false, true]) {
        const sum = lines.reduce((s, l) => s + (each ? l.value * l.qty : l.value), 0);
        const units = lines.reduce((n, l) => n + l.qty, 0);
        if (total > 0 && !(sum >= total * 0.6 && sum <= total * 1.25 + 1)) continue;
        if (items > 0 && units !== items && lines.length !== items) continue;
        const gap = total > 0 ? Math.abs(total - sum) : -lines.length;
        if (!best || gap < best.gap) {
          best = { gap, lines: lines.map((l) => ({ el: l.el, name: l.name, qty: l.qty, price: Math.round((each ? l.value * l.qty : l.value) * 100) / 100 })) };
        }
        break;
      }
    }
    return best ? best.lines : null;
  }

  // ---- The highlight ------------------------------------------------------------------------------
  let current = null;

  function unhighlight() {
    if (current) current();
    current = null;
  }

  // Draws a ring round one line of the shop's basket, with a label, and keeps it there while the
  // page scrolls. It goes when the line leaves the page (taken out), on Escape, on its ×, or after
  // two minutes.
  function highlight(el, label) {
    unhighlight();
    if (!el || !el.isConnected) return false;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const host = document.createElement('div');
    host.setAttribute('data-till-morning-fit', '');
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>
      :host { all: initial; }
      .ring { position: fixed; z-index: 2147483646; pointer-events: none; border: 3px solid #FFC94D; border-radius: 14px;
        box-shadow: 0 0 0 4px rgba(255,201,77,.25), 0 10px 30px -10px rgba(0,0,0,.5); animation: glow 1.4s ease-in-out infinite; }
      .tag { position: fixed; z-index: 2147483647; display: flex; align-items: center; gap: 8px; max-width: 320px; box-sizing: border-box;
        background: #15183F; color: #F3F2FF; border: 1.5px solid #2E3374; border-radius: 99px; padding: 6px 6px 6px 12px;
        font: 700 13px/1.3 "Figtree", -apple-system, "Segoe UI", system-ui, sans-serif; box-shadow: 0 8px 20px -8px rgba(0,0,0,.6); }
      .tag b { color: #FFC94D; }
      .tag button { border: 0; background: #2A2F72; color: #F3F2FF; width: 22px; height: 22px; border-radius: 99px; cursor: pointer; font: 700 14px system-ui; flex: none; }
      @keyframes glow { 50% { box-shadow: 0 0 0 8px rgba(255,201,77,.12), 0 10px 30px -10px rgba(0,0,0,.5); } }
      @media (prefers-reduced-motion: reduce) { .ring { animation: none; } }
    </style><div class="ring"></div><div class="tag" role="status"><span>☾ ${label}</span><button aria-label="Hide">×</button></div>`;
    document.documentElement.appendChild(host);
    const ring = shadow.querySelector('.ring');
    const tag = shadow.querySelector('.tag');
    let alive = true;
    const place = () => {
      if (!alive) return;
      if (!el.isConnected || !shown(el)) return stop();
      const r = el.getBoundingClientRect();
      Object.assign(ring.style, { top: `${r.top - 6}px`, left: `${r.left - 6}px`, width: `${r.width + 6}px`, height: `${r.height + 6}px` });
      const above = r.top > 44;
      Object.assign(tag.style, { top: `${above ? r.top - 42 : r.bottom + 10}px`, left: `${Math.max(8, Math.min(r.left, innerWidth - 330))}px` });
      requestAnimationFrame(place);
    };
    const onKey = (e) => { if (e.key === 'Escape') stop(); };
    const timer = setTimeout(() => stop(), 120000);
    function stop() {
      if (!alive) return;
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
      host.remove();
      if (current === stop) current = null;
    }
    tag.querySelector('button').addEventListener('click', stop);
    document.addEventListener('keydown', onKey, true);
    current = stop;
    place();
    return true;
  }

  // The same line on another page of the shop (the basket after "Back to my basket"), by its name.
  // The line with this name on another page of the same shop (back in the basket), or null. Only
  // a line that's certainly in the basket (a Remove button or a quantity next to it): a "Recently
  // viewed" tile of the same thing must never get the ring. Two lines of that name at different
  // prices (two sizes) give null too, since the card named one price.
  function find(doc, name) {
    const want = clean(name).toLowerCase();
    const hits = candidates(doc).filter((l) => l.sure && clean(l.name).toLowerCase() === want);
    if (!hits.length || hits.some((l) => Math.abs(l.value / l.qty - hits[0].value / hits[0].qty) > 0.01)) return null;
    const l = hits[0];
    return { el: l.el, name: l.name, qty: l.qty, price: l.value };
  }

  TM.lines = { read, highlight, unhighlight, find };
})(typeof globalThis !== 'undefined' ? globalThis : this);
