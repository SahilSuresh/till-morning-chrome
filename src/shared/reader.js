// Reads checkout pages, on this computer only. The checkout detection and findTotal rules are
// the Safari extension's (targets/SafariExtension/content.js) so both read baskets the same way.
// New here: order-confirmation pages (to count real orders) and pay-in-3 offers.
(function (root) {
  const TM = (root.TM = root.TM || {});

  const CHECKOUT_PATH = /checkout|basket|\/cart|\/bag|shopping-?bag|payment|order-?summary|place-?order|secure/i;
  // Off a checkout-looking path, only phrases from a real payment step count. Safari also takes
  // "buy now", "order summary" and "proceed to checkout", but those sit on product pages and
  // mini-baskets, and on a desktop screen the card would land where nobody is paying yet.
  const CHECKOUT_TEXT = /place (your )?order|pay now|complete (your )?purchase|confirm and pay/i;
  // Also "/confirmation" on its own (JD /confirmation, Nike /gb/checkout/confirmation) and pay-success
  // pages (Shein /pay/result/success, Temu /bgp_guest_pay_success.html). The text still has to say so.
  const CONFIRM_PATH = /order-?(confirm|complete|received|success)|thank-?you|checkout\/(success|complete)|\/confirmation\b|pay\/result\/success|pay_success|\/orders?\/[a-z0-9-]+\/?(confirm|thanks)?/i;
  const CONFIRM_TEXT = /thank(s| you) for (your|the) (order|purchase)|your order (has been|is) (placed|confirmed|received)|order (number|no\.?|#)\s*[:#]?\s*(?=[A-Z0-9-]*\d)[A-Z0-9-]{4,}|we've received your order|order confirmed/i;
  // Named providers first: "Pay in 3 with Klarna" should say Klarna. A plain "PayPal" button is
  // not pay-later, only PayPal's Pay in 3 is.
  const PAY_LATER = [
    ['Klarna', /\bklarna\b/i], ['Clearpay', /\bclearpay\b/i], ['Afterpay', /\bafterpay\b/i],
    ['PayPal Pay in 3', /\bpaypal pay in 3\b/i], ['Laybuy', /\blaybuy\b/i], ['Zilch', /\bzilch\b/i],
    ['Pay in 3', /\bpay in [34]\b/i],
  ];

  // ---- Reading the total (same rules as the app's findTotal) ----------------------------------
  // "£1,234.00" is a thousand pounds, not £1.23: thousands groups first, then "12.50" / "12,50".
  const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,5}(?:[.,]\d{1,2})?`;
  const BARE = String.raw`\d{1,3}(?:,\d{3})+\.\d{2}|\d{1,5}[.,]\d{2}`;
  const AMOUNT = new RegExp(String.raw`(?:£|GBP\s?|\$|€)\s?(${NUM})(?!\d|,\d)|(?:^|[^\d.,£$€])(${BARE})(?!\d)`, 'g');

  function toNumber(raw) {
    if (/,\d{3}(?:\D|$)/.test(raw)) return parseFloat(raw.replace(/,/g, ''));
    return parseFloat(raw.replace(',', '.'));
  }

  function amounts(line) {
    const out = [];
    for (const m of String(line).matchAll(AMOUNT)) {
      const v = toNumber(m[1] || m[2] || '');
      if (v > 0) out.push(v);
    }
    return out;
  }

  const CODES = 'GBP|EUR|USD|AUD|CAD|NZD|CHF|SEK|NOK|DKK|PLN|CZK|HKD|SGD|JPY';
  const CURRENCY_LINE = new RegExp(`^\\s*(${CODES})\\s*$`);
  const CURRENCY_CODE = new RegExp(`\\b(${CODES})\\b`, 'g');
  function findTotal(lines) {
    const isTotal = /\btotal\b|amount to pay|you pay|to pay/i;
    const notTotal = /sub-?total|items total|saving|discount|delivery|postage|shipping|vat|tax|before/i;
    // "Total (excluding delivery)" (Selfridges, M&S, JD) and "Total inc. VAT" are still the total: the
    // words in brackets, or after excl./incl., only say what it covers.
    const QUALIFIER = /\b(excl?(uding|\.)?|incl?(uding|\.)?|inc\.?)\s+(delivery|shipping|postage|vat|tax(es)?)\b/gi;
    const plain = (l) => l.replace(/\([^)]*\)/g, ' ').replace(QUALIFIER, ' ');
    const qualifierOnly = (l) => !plain(l).replace(/[^a-z]/gi, '') && /[a-z]/i.test(l) && !amounts(l).length;
    const priceOnly = (l) => amounts(l).length > 0 && l.replace(AMOUNT, '').replace(CURRENCY_CODE, '').replace(/[^a-z]/gi, '').length <= 2;
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i];
      if (!isTotal.test(l) || notTotal.test(plain(l))) continue;
      // Struck-through old price first, then the price you pay: take the last.
      const found = [...amounts(l)];
      // Shopify's checkout puts the currency on its own line: "Total", "GBP", "£148.50"; M&S and JD put
      // "(Excluding delivery)" there. Only real currency codes and those qualifiers count, so a line
      // like "VAT" still stops the look-ahead.
      for (let j = i + 1; j < Math.min(lines.length, i + 4) && (priceOnly(lines[j]) || CURRENCY_LINE.test(lines[j]) || qualifierOnly(lines[j])); j++) found.push(...amounts(lines[j]));
      if (found.length) return found[found.length - 1];
    }
    return null; // no fallback on web pages: product grids have too many prices
  }

  function itemCount(lines) {
    for (const l of lines) {
      const m = l.match(/\b(\d{1,2})\s+items?\b/i) || l.match(/\b(?:basket|bag|cart)\s*\((\d{1,2})\)/i);
      if (m) return parseInt(m[1], 10);
    }
    return undefined;
  }

  const toLines = (text) => String(text).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4000);

  // What kind of page is this? 'confirmation' wins over 'checkout' (thank-you pages repeat the total).
  function pageKind(url, text) {
    const u = new URL(url);
    const where = u.pathname + u.search;
    const head = String(text).slice(0, 20000);
    if (CONFIRM_PATH.test(where) && CONFIRM_TEXT.test(head)) return 'confirmation';
    if (CONFIRM_TEXT.test(head) && /thank/i.test(head.slice(0, 3000))) return 'confirmation';
    if (CHECKOUT_PATH.test(where) || CHECKOUT_TEXT.test(head)) return 'checkout';
    return 'other';
  }

  // At checkout: the pay-later services the page offers ("Klarna", "Clearpay"), for a note that
  // says what happens if you use one. Offered isn't chosen: the card says "if".
  function offered(text) {
    const head = String(text).slice(0, 40000);
    const names = PAY_LATER.filter(([, re]) => re.test(head)).map(([name]) => name);
    // "PayPal Pay in 3" also matches the plain "Pay in 3".
    return names.length > 1 ? names.filter((n) => n !== 'Pay in 3') : names;
  }

  // On an order page: the pay-later service this order was paid with, or null. Shops list Klarna
  // and Clearpay among the ways to pay (footers, "Continue with Klarna" buttons, "3 interest-free
  // payments" adverts), so a name alone says nothing. It counts on a line that says "Paid with",
  // or under a "Payment method" line when it isn't one of a list of ways to pay. A miss only loses
  // the "still to pay" dates (the whole price counts either way); a wrong hit would invent them.
  const PAID_WITH = /\bpaid (with|by|using|via)\b/i;
  const PAYMENT_LINE = /\bpayment (method|type|details)\b|^payment:?$|\bpaying (with|by)\b|\b(first|next|remaining) (payment|instal?ment)s?\b|\binstal?ment plan\b/i;
  const ON_OFFER = /we accept|ways to pay|continue with|check ?out with|express|or pay with|learn more|find out more|interest[- ]free|available|eligible/i;
  const METHOD = /\b(visa|mastercard|maestro|amex|american express|paypal|apple pay|google pay|klarna|clearpay|afterpay|laybuy|zilch|gift card)\b/gi;
  function payLater(text) {
    const ls = toLines(String(text).slice(0, 40000));
    for (let i = 0; i < ls.length; i++) {
      const hit = PAY_LATER.find(([, re]) => re.test(ls[i]));
      if (!hit) continue;
      if (PAID_WITH.test(ls[i])) return hit[0];
      const around = ls.slice(Math.max(0, i - 2), i + 3).join('\n');
      if (ON_OFFER.test(around)) continue;
      if (new Set((around.match(METHOD) || []).map((m) => m.toLowerCase())).size > 1) continue;
      if (ls.slice(Math.max(0, i - 2), i + 1).some((l) => PAYMENT_LINE.test(l))) return hit[0];
    }
    return null;
  }

  // The order number on a thank-you page, so a reload doesn't count the order twice. It never
  // leaves the tab: the content script keeps only a tag of it.
  function orderRef(text) {
    const m = String(text).slice(0, 20000).match(/order (?:number|no\.?|#|reference|ref\.?)\s*(?:is)?\s*[:#]?\s*((?=[A-Z0-9-]*\d)[A-Z0-9-]{4,})/i);
    return m ? m[1].toUpperCase() : null;
  }

  // One call for the content script: everything the card needs from the page.
  function readPage(url, text) {
    const lines = toLines(text);
    const kind = pageKind(url, text);
    const total = kind === 'other' ? null : findTotal(lines);
    return {
      kind,
      total: total && total >= 1 ? Math.round(total * 100) / 100 : null,
      items: itemCount(lines),
      payLater: kind === 'confirmation' ? payLater(text) : null,
      offers: kind === 'checkout' ? offered(text) : [],
      ref: kind === 'confirmation' ? orderRef(text) : null,
    };
  }

  TM.reader = { amounts, findTotal, itemCount, pageKind, payLater, offered, orderRef, readPage, CHECKOUT_PATH, CONFIRM_PATH };
})(typeof globalThis !== 'undefined' ? globalThis : this);
