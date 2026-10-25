// Till Morning shop check, engine v1 (round 2: tuned on all round-1 shops).
// Pure functions only: no Chrome, Safari or Node APIs, so the same file can run in the Chrome
// extension, the Safari extension and the iPhone Share extension (JavaScriptCore).
//
// analyze(snapshot, ctx) → { level, signals, reasons, counts }
//   snapshot: what a content script (or the test crawler) saw. See README for the shape.
//   ctx: bundled lists { brands, prices, knownRetailers, topSites, templates } plus options.
// Levels: 'high' (High risk), 'look' (Worth a closer look), 'none' (No risk signals found).

export const LEVELS = { HIGH: 'high', LOOK: 'look', NONE: 'none' };

// ---- Small helpers ------------------------------------------------------------------------------

const TWO_LEVEL = new Set([
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'uk.com', 'uk.net',
  'com.au', 'net.au', 'co.nz', 'com.cn', 'com.hk', 'co.jp', 'com.br', 'co.za', 'com.tr',
]);

export function registrableDomain(host) {
  const h = String(host || '').toLowerCase().replace(/^www\d?\./, '').replace(/\.$/, '');
  const parts = h.split('.');
  if (parts.length <= 2) return h;
  const last2 = parts.slice(-2).join('.');
  return TWO_LEVEL.has(last2) ? parts.slice(-3).join('.') : last2;
}

const label = (domain) => domain.split('.')[0];
const tld = (domain) => domain.slice(domain.indexOf('.') + 1);

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

// Same money pattern as the Safari extension's content.js.
const AMOUNT = /(?:£|GBP\s?|\$|€)\s?(\d{1,5}(?:,\d{3})*(?:\.\d{1,2})?)/g;
export function amounts(line) {
  const out = [];
  for (const m of String(line).matchAll(AMOUNT)) {
    const v = parseFloat(m[1].replace(/,/g, ''));
    if (v > 0) out.push(v);
  }
  return out;
}

const DAY = 86400000;
const sameOrSub = (domain, list) => list.some((d) => domain === d || domain.endsWith('.' + d));

function allText(snapshot) {
  return (snapshot.pages || []).map((p) => `${p.title || ''}\n${p.text || ''}`).join('\n');
}
function pagesOf(snapshot, kinds) {
  return (snapshot.pages || []).filter((p) => kinds.includes(p.kind));
}

// "Was £105 now £29" style pairs, plus "70% off" text. Returns discounts as fractions (0.72).
export function discounts(text) {
  const out = [];
  for (const line of String(text).split('\n')) {
    const a = amounts(line);
    if (a.length >= 2 && a.length <= 4) {
      const hi = Math.max(...a), lo = Math.min(...a);
      if (hi > lo && hi < 20000) out.push(1 - lo / hi);
    }
    for (const m of line.matchAll(/(\d{2})\s?%\s?off/gi)) out.push(parseInt(m[1], 10) / 100);
  }
  return out.filter((d) => d > 0 && d < 0.99);
}

// ---- Signals ------------------------------------------------------------------------------------
// Each check returns null or { id, weight: 'strong'|'medium'|'weak', reason }.

function domainAge(s, ctx) {
  if (ctx.noLookup || !s.rdap || !s.rdap.registered) return null;
  const now = Date.parse(s.capturedAt || ctx.now || new Date().toISOString());
  const days = Math.floor((now - Date.parse(s.rdap.registered)) / DAY);
  if (!(days >= 0)) return null;
  const said = days < 1 ? 'today' : days === 1 ? '1 day ago' : days < 60 ? `${days} days ago` : `${Math.round(days / 30.4)} months ago`;
  if (days < 90) return { id: 'new_site', weight: 'strong', reason: `Website registered ${said}`, days };
  if (days < 365) return { id: 'young_site', weight: 'medium', reason: `Website registered ${said}`, days };
  return null;
}

// The registrar comes back in the same RDAP answer as the age, so this costs no extra lookup.
// Fake-shop networks buy fresh and second-hand (recycled) addresses in bulk through registrars in
// mainland China and Hong Kong; UK shops almost never do.
const CN_REGISTRAR = /alibaba|hichina|cloud yuqu|xin ?net|west dimension|west263|gname|nicenic|\bename\b|bizcn|35\.com|35 technology|now\.cn|todaynic|dnspod|tencent|juming|zhongwan|cnobin|dominet|\b(beijing|shanghai|shenzhen|hangzhou|guangzhou|chengdu|xiamen|hefei)\b|[\u4e00-\u9fff]/i;
function registrarAbroad(s, ctx) {
  if (ctx.noLookup || !s.rdap || !s.rdap.registrar) return null;
  if (!CN_REGISTRAR.test(s.rdap.registrar)) return null;
  return { id: 'cn_registrar', weight: 'strong', reason: 'The web address was bought through a registrar in China, which UK shops rarely use', registrar: s.rdap.registrar };
}

function mentionedBrands(s, ctx) {
  const titles = (s.pages || []).map((p) => p.title || '').join(' ').toLowerCase();
  const text = allText(s).toLowerCase();
  return (ctx.brands || []).filter((b) =>
    b.tokens.some((t) => {
      const re = new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
      return re.test(titles) || (text.match(re) || []).length >= 3;
    }),
  );
}

function isKnownSeller(domain, ctx, brand) {
  return sameOrSub(domain, brand ? brand.official : []) || sameOrSub(domain, ctx.knownRetailers || []);
}

function brandDiscount(s, ctx, domain) {
  const text = allText(s);
  const d = discounts(text);
  const deep = d.filter((x) => x >= 0.5);
  if (!deep.length) return null;
  for (const b of mentionedBrands(s, ctx)) {
    if (isKnownSeller(domain, ctx, b)) continue;
    const top = Math.round(Math.max(...deep) * 100);
    return { id: 'brand_discount', weight: 'strong', reason: `Sells ${b.name} at ${top}% off, but isn't ${b.name} or a known stockist`, brand: b.name };
  }
  return null;
}

function lookalike(s, ctx, domain) {
  const lab = label(domain);
  const words = lab.split(/[-_]/);
  for (const b of ctx.brands || []) {
    if (isKnownSeller(domain, ctx, b)) continue;
    for (const off of b.official) {
      const ol = label(off);
      if (ol.length < 4) continue;
      const contains = words.includes(ol) || (lab.includes(ol) && lab !== ol);
      const close = lab !== ol && lab.length >= 4 && levenshtein(lab, ol) <= (ol.length >= 7 ? 2 : 1);
      if (contains || close) return { id: 'lookalike', weight: 'strong', reason: `The address imitates ${off}`, brand: b.name };
    }
  }
  return null;
}

function priceBelow(s, ctx) {
  const product = pagesOf(s, ['product', 'checkout']);
  for (const p of product) {
    const hay = `${p.title || ''}\n${(p.text || '').slice(0, 3000)}`.toLowerCase();
    for (const item of ctx.prices || []) {
      if (!item.match.every((w) => hay.includes(w))) continue;
      // Skip lines that state a threshold ("free delivery on orders over £50"), not a price.
      const priceLines = `${p.title || ''}\n${(p.text || '').slice(0, 3000)}`.split('\n').filter((l) => !/\b(over|orders?|spend|delivery|shipping|threshold)\b/i.test(l));
      const shown = amounts(priceLines.join('\n')).filter((v) => v >= 3);
      if (!shown.length) continue;
      const price = Math.min(...shown);
      if (price < item.typical * 0.4) {
        return { id: 'price_below', weight: 'strong', reason: `£${Math.round(price)}, while ${item.name} usually sells for about £${item.typical}`, item: item.name };
      }
    }
  }
  // Blanket deep discounts across the shop.
  const d = discounts(allText(s));
  if (d.length >= 5 && d.filter((x) => x >= 0.7).length / d.length >= 0.6) {
    return { id: 'blanket_discount', weight: 'medium', reason: 'Almost everything is 70% off or more' };
  }
  return null;
}

const SAFE_PAY = /\b(visa|mastercard|maestro|amex|american express|paypal|apple pay|google pay|klarna|clearpay|shop pay|credit card|debit card|card number)\b/i;
const RISKY_PAY = /\b(bank transfer|direct bank transfer|wire transfer|bacs|faster payments?|bitcoin|crypto(currency)?|usdt|western union|friends and family)\b/i;
function riskyPayment(s) {
  // Only a real checkout page counts (not a home page that matched "cart"), and Shopify-hosted
  // checkouts always offer cards, even when the card fields sit in frames the text can't see.
  const checkout = pagesOf(s, ['checkout']).filter((p) => /checkout|payment/i.test(`${p.url || ''} ${p.title || ''}`) && !/\/checkouts\//.test(p.url || ''));
  if (!checkout.length) return null;
  const text = checkout.map((p) => p.text || '').join('\n');
  if (RISKY_PAY.test(text) && !SAFE_PAY.test(text)) {
    return { id: 'risky_payment', weight: 'strong', reason: 'Only bank transfer, crypto or gift cards accepted' };
  }
  return null;
}

// A discount for paying in a way that has no buyer protection.
const UNPROTECTED_DISCOUNT = /(pay(ing|ment)?\s+(via|with|by|in)\s+(bitcoin|crypto|btc|usdt)|\b(bitcoin|crypto(currency)?|btc|usdt|bank transfer|zelle|cash app)\b[^.\n]{0,60}(discount|\d{1,2}\s?% off)|(discount|\d{1,2}\s?% off)[^.\n]{0,40}\b(bitcoin|crypto(currency)?|btc|usdt|zelle)\b)/i;
function unprotectedDiscount(s) {
  if (!UNPROTECTED_DISCOUNT.test(allText(s))) return null;
  return { id: 'crypto_discount', weight: 'strong', reason: 'Offers a discount for paying by crypto or bank transfer, which has no buyer protection' };
}

// Controlled drugs sold openly: shops like this take the money and send nothing.
const DRUGS = /\b(mdma|cocaine|ketamine|fentanyl|oxycodone|oxycontin|xanax|adderall|alprazolam|research chemicals)\b/i;
function controlledDrugs(s) {
  const text = allText(s);
  const hits = text.match(new RegExp(DRUGS.source, 'gi')) || [];
  if (hits.length < 2) return null;
  return { id: 'drugs', weight: 'strong', reason: 'Sells controlled drugs, which no legitimate UK shop does' };
}

const flat = (t) => String(t).toLowerCase().replace(/[\u2018\u2019\u02bc]/g, "'").replace(/\s+/g, ' ');
function template(s, ctx) {
  const text = flat(allText(s));
  for (const t of ctx.templates || []) {
    if (t.all.every((w) => text.includes(flat(w)))) {
      return { id: 'template', weight: 'strong', reason: 'Uses stock wording copied across many fake and overseas drop-shipping shops', template: t.id };
    }
  }
  const closing = /(closing down|closure sale|store closing|shop closing|we are closing|we're closing|retiring|final clearance|closing our doors|our final sale|final (autumn|summer|winter|spring|clearance) sale|grand final sale|farewell sale|anniversary sale)/i;
  const story = /(family business|family-run|family run|our family|generations?|after \d{1,2} years|for \d{1,2} years|since 19\d\d|\d{1,2} years strong|(\d{1,2}|twelve|fifteen|twenty|thirty) years of (making|experience|serving)|celebrating \d{1,2} years)/i;
  if (closing.test(text) && story.test(text)) {
    return { id: 'closing_story', weight: 'medium', reason: 'A "closing down after many years" story, a common fake-shop script' };
  }
  return null;
}

const COMPANY_NO = /((company|co\.?|registered|registration|reg\.?)\s*(registration\s*|reg(istered|istration)?\.?\s*)?(no\.?|number|num\.?|reg\.?|#)?\s*[:#.]?\s*(\d{8}|\d{7}|sc\d{6}|ni\d{6}|oc\d{6})\b)|registered in (england|scotland|wales|northern ireland)|companies house/i;
const VAT_NO = /\bvat\s*(reg(istration)?\.?\s*)?(no\.?|number)?\s*[:#]?\s*gb\s?\d{3}\s?\d{4}\s?\d{2}\b/i;
const UK_POSTCODE = /\b(GIR ?0AA|[A-PR-UWYZ][A-HK-Y]?\d[A-Z\d]? ?\d[ABD-HJLNP-UW-Z]{2})\b/;
const PHONE = /(\+44\s?\(?0?\)?\s?\d{2,4}|\b0\d{2,4})[\s-]?\d{3,4}[\s-]?\d{3,4}\b/;
const EMAIL = /[a-z0-9._%+-]+@([a-z0-9.-]+\.[a-z]{2,})/gi;
const FREE_MAIL = /^(gmail|googlemail|outlook|hotmail|live|yahoo|ymail|aol|icloud|me|qq|163|126|proton|protonmail|gmx|mail|yandex)\./i;

function companyDetails(s) {
  const text = allText(s);
  const out = [];
  const hasCompany = COMPANY_NO.test(text) || VAT_NO.test(text);
  const hasAddress = UK_POSTCODE.test(text);
  const hasPhone = PHONE.test(text);
  if (!hasCompany && !hasAddress) {
    out.push({ id: 'no_company', weight: 'medium', reason: hasPhone ? 'No company number or UK address on any page' : 'No company number, UK address or phone number on any page' });
  }
  const emails = [...text.matchAll(EMAIL)].map((m) => m[1].toLowerCase());
  if (emails.length && emails.every((d) => FREE_MAIL.test(d))) {
    const which = emails[0].split('.')[0];
    const name = which === 'gmail' || which === 'googlemail' ? 'a Gmail' : which === 'outlook' || which === 'hotmail' ? 'an Outlook' : 'a free email';
    out.push({ id: 'free_email', weight: 'medium', reason: `The only contact is ${name} address` });
  }
  return out;
}

function urgency(s) {
  const out = [];
  if (s.timer && s.timer.reset) out.push({ id: 'timer_reset', weight: 'medium', reason: 'The countdown timer restarted when the page reloaded' });
  const text = allText(s);
  if (/\b\d{1,3} (people|others|customers) (are )?(viewing|looking at|watching)|\bsold \d+ in (the )?last \d+ hours?/i.test(text)) {
    out.push({ id: 'viewers_widget', weight: 'weak', reason: 'Shows "people viewing now" pressure messages' });
  }
  if (/(due to high demand|only \d{1,3} (items?|pieces?|units?) (remain|are left|left) at (this|the current) price|only a limited number of items are left)/i.test(text)) {
    out.push({ id: 'scarcity_script', weight: 'weak', reason: 'Says stock is about to run out "due to high demand"' });
  }
  if (/(return address (will be|is) (provided|sent|given)|contact us (first )?(to|for) (get |obtain )?(the )?return address|do not send (it|items|returns|anything) back (to|without)|don.t send anything back)/i.test(text)) {
    out.push({ id: 'hidden_returns', weight: 'weak', reason: 'The return address is only given out on request' });
  }
  return out;
}

function returnsAbroad(s) {
  const policy = pagesOf(s, ['policy', 'checkout', 'home']).map((p) => p.text || '').join('\n');
  const claimsUk = /\b(london|manchester|birmingham|uk-based|uk based|british brand|based in the uk|in england)\b/i.test(allText(s));
  const abroad = /\b(china|hong kong|shenzhen|guangzhou|dongguan|yiwu|hangzhou|putian|vietnam|malaysia)\b/i;
  const returnsBit = policy.split('\n').filter((l) => /return|refund|send (it|items) back/i.test(l)).join('\n');
  if (claimsUk && abroad.test(returnsBit)) {
    return { id: 'returns_abroad', weight: 'medium', reason: 'Returns go outside the UK, though it says it\'s a UK shop' };
  }
  return null;
}

function hollowSocial(s) {
  const links = (s.pages || []).flatMap((p) => p.links || []);
  const social = links.filter((l) => /facebook|instagram|tiktok|twitter|pinterest|youtube/i.test(`${l.href} ${l.text}`));
  if (!social.length) return null;
  const hollow = social.filter((l) => {
    const h = String(l.href || '').trim();
    if (!h || h === '#' || /^javascript:/i.test(h)) return true;
    try {
      const u = new URL(h);
      return /(facebook|instagram|tiktok|twitter|x|pinterest|youtube)\.com$/i.test(u.hostname.replace(/^www\./, '')) && (u.pathname === '/' || u.pathname === '');
    } catch (e) {
      return false;
    }
  });
  if (hollow.length === social.length) return { id: 'hollow_social', weight: 'weak', reason: 'Social media links go nowhere' };
  return null;
}

// The business behind the shop is abroad: an address or company form outside the UK named as the
// operator, company or return address. Payment and platform companies are ignored.
const ABROAD = /\b(hong kong|kowloon|shenzhen|guangzhou|dongguan|yiwu|hangzhou|xiamen|fujian|zhejiang|guangdong|jiangsu|shanghai|beijing|china|delaware|wyoming|sheridan|cyprus|nicosia|limassol|singapore|vietnam|malaysia|united states|usa|texas|california|florida|new york|nevada|colorado|netherlands|amsterdam|lithuania|estonia|bulgaria|istanbul|dubai)\b/i;
const OPERATOR_LINE = /(address\s*[:：]|company name|registered (office|address)|operated by|business address|return address|our (office|warehouse) is|located (in|at)|company address|headquarter)/i;
const FOREIGN_FORM = /\b(LLC|L\.L\.C\.|co\.,?\s?(ltd|limited)|(trading|technology|network|e-?commerce) co\b|sp\. z o\.o\.|s\.r\.o\.|UAB)\b/i;
const PLATFORM = /(payment gateway|if you are located|google|shopify|meta|facebook|paypal|klarna|stripe|apple|amazon|microsoft|clearpay|afterpay|tiktok|instagram|pinterest|youtube|twitter|cloudflare|hcaptcha|recaptcha)/i;
// Presents itself as a British shop: a .uk address, a UK place in its name, or says so on the page.
function claimsUk(s, domain) {
  const home = (s.pages || [])[0] || {};
  if (/\.uk$/.test(domain) || /(london|^uk|uk$|-uk|britain|british|england|scotland|wales|chelsea|mayfair|kensington|notting|soho|cotswold)/i.test(label(domain))) return true;
  if (/(london|britain|british|england)/i.test(home.title || '')) return true;
  return /\b(uk[- ]based|based in (the )?(uk|united kingdom|london|england)|british (brand|company|boutique|family)|london boutique|family[- ]run .{0,30}(london|uk|england))\b/i.test(allText(s));
}

function foreignOperator(s, domain) {
  const lines = allText(s).split('\n').filter((l) => l.length < 300 && !PLATFORM.test(l));
  for (const l of lines) {
    if ((l.match(new RegExp(ABROAD.source, 'gi')) || []).length >= 4) continue; // a list of countries, not an address
    if ((OPERATOR_LINE.test(l) && ABROAD.test(l)) || FOREIGN_FORM.test(l)) {
      // Saying "British" while the business sits abroad is the classic fake-boutique story.
      if (claimsUk(s, domain)) return { id: 'foreign_operator', weight: 'strong', reason: 'It presents itself as a UK shop, but the business behind it is based abroad' };
      return { id: 'foreign_operator', weight: 'medium', reason: 'The business behind it is registered or based outside the UK' };
    }
  }
  return null;
}

// Standard delivery that takes two weeks or more usually means it ships from overseas.
const DAYS_RANGE = /(\d{1,2})\s?(?:-|–|to|~)\s?(\d{1,2})\s*(?:business|working)?\s*days/gi;
const SHIP_CTX = /(deliver|shipping|transit|dispatch|arriv|standard|express|post)/i;
const NOT_DOMESTIC = /(international|overseas|worldwide|rest of (the )?world|europe|\beu\b|\busa\b|united states|canada|australia|ireland|outside (the )?uk|non-uk|remote|highlands|islands|refund|return|reply|respond|inspection|bank|processing)/i;
function slowShipping(s) {
  let worst = 0;
  for (const l of allText(s).split('\n')) {
    if (l.length > 400 || !SHIP_CTX.test(l) || NOT_DOMESTIC.test(l)) continue;
    for (const m of l.matchAll(DAYS_RANGE)) {
      const hi = parseInt(m[2], 10);
      if (hi <= 60 && hi > worst) worst = hi;
    }
  }
  if (worst >= 10) return { id: 'slow_shipping', weight: 'medium', reason: `Delivery takes up to ${worst} days, which usually means it ships from abroad` };
  return null;
}

const RISKY_TLD = new Set(['shop', 'store', 'top', 'online', 'xyz', 'site', 'club', 'vip', 'buzz', 'icu', 'cfd', 'sbs', 'fun', 'live', 'life', 'click', 'boutique']);
function addressPattern(domain) {
  const saleWord = /(outlet|sale|clearance|discount|official|cheap|deals?|factory|uksale|ukstore)/i.test(label(domain));
  if (RISKY_TLD.has(tld(domain)) && saleWord) return { id: 'address_pattern', weight: 'weak', reason: `A .${tld(domain)} address with sale words in it` };
  return null;
}

// Brand shops live on the brand's own address; "official" in a shop address is a fake-shop habit.
function officialAddress(domain) {
  if (!/official|officiel|oficial|offiziell/i.test(label(domain))) return null;
  return { id: 'official_address', weight: 'strong', reason: 'The address calls itself "official", but it isn\'t a known official site' };
}

// Shop builders used almost only by cross-border sellers in China, seen from where they keep images.
const CN_PLATFORM_HOST = /(^|\.)(staticdj\.com|shoplazza\.com|myshopline\.com|shoplineimg\.com|shopyy\.com|ueeshop\.com|ojtlnsa\.com|spacegone\.com|eumastore\.com|xshoppy\.com|funpinpin\.com|oemsaas\.com)$/i;
const CN_PLATFORM_PATH = /\/cdn\/shop\/files\/image\/[0-9a-f]{40}(-\d+)?\.(png|jpe?g|webp|gif)/i;
function shopPlatform(s) {
  const srcs = (s.pages || []).flatMap((p) => (p.images || []).map((i) => String(i.src || '')));
  const hit = srcs.some((src) => {
    if (CN_PLATFORM_PATH.test(src)) return true;
    try { return CN_PLATFORM_HOST.test(new URL(src).hostname); } catch (e) { return false; }
  });
  if (!hit) return null;
  return { id: 'cn_platform', weight: 'strong', reason: 'Built on a shop platform used mostly by sellers based in China' };
}

// ---- Trust anchors ------------------------------------------------------------------------------

function trustAnchors(s, ctx, domain, signals) {
  const out = [];
  const ageDays = s.rdap && s.rdap.registered
    ? Math.floor((Date.parse(s.capturedAt || ctx.now || new Date().toISOString()) - Date.parse(s.rdap.registered)) / DAY)
    : null;
  const rank = ctx.topSites ? ctx.topSites.get(domain) : undefined;
  if (rank && (ageDays === null || ageDays > 3 * 365)) out.push('top_site');
  if (sameOrSub(domain, ctx.knownRetailers || [])) out.push('known_retailer');
  if (COMPANY_NO.test(allText(s)) && ageDays !== null && ageDays > 2 * 365) out.push('company_and_old');
  if ((ctx.trusted || []).includes(domain)) out.push('user_trusted');
  // A UK company number and UK address together can be checked at Companies House. They don't
  // count when the shop's own setup points abroad.
  const abroadSetup = signals.some((x) => ['cn_registrar', 'cn_platform', 'foreign_operator', 'returns_abroad'].includes(x.id));
  const text = allText(s);
  if (!abroadSetup && COMPANY_NO.test(text) && UK_POSTCODE.test(text)) out.push('uk_company_shown');
  return out;
}

// ---- Scoring ------------------------------------------------------------------------------------

export function analyze(snapshot, ctx = {}) {
  const domain = registrableDomain(snapshot.host || (snapshot.url ? new URL(snapshot.url).hostname : ''));
  const raw = [
    domainAge(snapshot, ctx),
    registrarAbroad(snapshot, ctx),
    brandDiscount(snapshot, ctx, domain),
    lookalike(snapshot, ctx, domain),
    priceBelow(snapshot, ctx),
    riskyPayment(snapshot),
    unprotectedDiscount(snapshot),
    controlledDrugs(snapshot),
    officialAddress(domain),
    shopPlatform(snapshot),
    template(snapshot, ctx),
    ...companyDetails(snapshot),
    ...urgency(snapshot),
    returnsAbroad(snapshot),
    foreignOperator(snapshot, domain),
    slowShipping(snapshot),
    hollowSocial(snapshot),
    addressPattern(domain),
  ].filter(Boolean);

  // One reason per brand: a lookalike address and a brand discount about the same brand are one story.
  const seen = new Set();
  const signals = raw.filter((x) => {
    const key = x.brand ? `brand:${x.brand}:${x.id === 'lookalike' ? 'addr' : 'price'}` : x.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const S = signals.filter((x) => x.weight === 'strong').length;
  const M = signals.filter((x) => x.weight === 'medium').length;
  const W = signals.filter((x) => x.weight === 'weak').length;

  let level = LEVELS.NONE;
  if ((S >= 1 && S + M + W >= 2) || M >= 3 || (M >= 2 && W >= 1)) level = LEVELS.HIGH;
  else if (S >= 1 || M >= 2 || (M >= 1 && W >= 2)) level = LEVELS.LOOK;

  const anchors = trustAnchors(snapshot, ctx, domain, signals);
  if (anchors.length && level === LEVELS.HIGH) level = LEVELS.LOOK;

  const order = { strong: 0, medium: 1, weak: 2 };
  const reasons = [...signals].sort((a, b) => order[a.weight] - order[b.weight]).slice(0, 4).map((x) => x.reason);
  const lookupFailed = !ctx.noLookup && !(snapshot.rdap && snapshot.rdap.registered) && !(ctx.topSites && ctx.topSites.get(domain));
  return { domain, level, signals, reasons, anchors, counts: { strong: S, medium: M, weak: W }, lookupFailed };
}
