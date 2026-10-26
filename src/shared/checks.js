// What the shop check looked at, as six things a person can picture: the web address, the site's
// age, its prices, pressure tricks, who runs it, and paying and returns. The frozen engine says
// which signals it found; this sorts them into the six so a card can tick each one off, or flag it.
// Used by the checkout card (on shop pages) and the pop-up's "Is this legit?". Plain strings only.
(function (root) {
  const TM = (root.TM = root.TM || {});
  let n = 0;

  const CHECKS = [
    { key: 'address', label: 'Address', ids: ['lookalike', 'official_address', 'address_pattern'] },
    { key: 'age', label: 'Site age', ids: ['new_site', 'young_site', 'cn_registrar'] },
    { key: 'prices', label: 'Prices', ids: ['brand_discount', 'price_below', 'blanket_discount', 'drugs'] },
    { key: 'pressure', label: 'Pressure', ids: ['timer_reset', 'scarcity_script', 'viewers_widget', 'closing_story'] },
    { key: 'owner', label: 'Who runs it', ids: ['no_company', 'free_email', 'foreign_operator', 'cn_platform', 'template', 'hollow_social'] },
    { key: 'pay', label: 'Payment', ids: ['risky_payment', 'crypto_discount', 'hidden_returns', 'returns_abroad', 'slow_shipping'] },
  ];
  const home = (id) => (CHECKS.find((c) => c.ids.includes(id)) || CHECKS[4]).key; // a new signal counts under "Who runs it"

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // How old the site is, from the registry's date: "26 years", "5 months", "9 days".
  function age(registered, now = Date.now()) {
    const t = Date.parse(registered || '');
    if (!t) return '';
    const days = Math.max(0, Math.floor((now - t) / 86400000));
    if (days >= 730) return `${Math.floor(days / 365.25)} years`;
    if (days >= 60) return `${Math.floor(days / 30.44)} months`;
    return `${days} day${days === 1 ? '' : 's'}`;
  }

  // Each of the six: 'ok' (nothing found), 'flag' (a signal), or 'skip' (not checked: the registry
  // didn't answer, so the site's age is unknown).
  function summarize(r) {
    const found = new Set((r.signals || []).map((x) => home(typeof x === 'string' ? x : x.id))); // ids from the worker, or the engine's own
    return CHECKS.map((c) => ({
      key: c.key,
      label: c.label,
      state: found.has(c.key) ? 'flag' : c.key === 'age' && r.lookupFailed ? 'skip' : 'ok',
    }));
  }

  // The shield: blue while it looks, mint for nothing found or a known shop, amber for a closer
  // look, coral for high risk.
  const MARKS = {
    ok: '<path d="M14 23.5l4.6 4.6 9.6-10.4" fill="none" stroke="#0E2A22" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>',
    look: '<path d="M16.6 17.6q0-4.6 4.4-4.6 4.4 0 4.4 4 0 2.6-3 3.8-1.5.6-1.5 2.4v.6" fill="none" stroke="#3A2600" stroke-width="3.2" stroke-linecap="round"/><circle cx="20.9" cy="29.4" r="2" fill="#3A2600"/>',
    high: '<path d="M21 12.5v10.5" stroke="#fff" stroke-width="3.8" stroke-linecap="round"/><circle cx="21" cy="29" r="2.3" fill="#fff"/>',
    busy: '<circle cx="19.4" cy="19.6" r="5.6" fill="none" stroke="#fff" stroke-width="3"/><path d="M23.6 23.8l4.6 4.6" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>',
    off: '<circle cx="14.6" cy="22" r="2" fill="#fff"/><circle cx="21" cy="22" r="2" fill="#fff"/><circle cx="27.4" cy="22" r="2" fill="#fff"/>',
  };
  const FILL = { ok: ['#8AF5CF', '#3FCF98'], look: ['#FFE08A', '#FFC23D'], high: ['#FF9E8A', '#F0574A'], busy: ['#93A5FF', '#4361FF'], off: ['#A9AEDC', '#6C71A8'] };
  function shield(tone, size = 38) {
    const id = `tms${(n += 1)}`;
    const [a, b] = FILL[tone] || FILL.off;
    return `<svg class="shield ${tone}" viewBox="0 0 42 46" width="${size}" height="${Math.round(size * 46 / 42)}" aria-hidden="true" focusable="false">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
      <path d="M21 2.5l16.5 6v12.2c0 11.4-7.2 19.4-16.5 22.8C11.7 40.1 4.5 32.1 4.5 20.7V8.5z" fill="url(#${id})" stroke="#fff" stroke-width="2.6" stroke-linejoin="round"/>
      ${MARKS[tone] || MARKS.off}</svg>`;
  }

  const MARK = { ok: '✓', flag: '!', skip: '–', busy: '' };
  const grid = (items, flagClass = 'flag') =>
    `<ul class="scan-grid">${items.map((c, i) => `<li class="${c.state === 'flag' ? flagClass : c.state}" style="--i:${i}"><span class="m" aria-hidden="true">${MARK[c.state]}</span>${esc(c.label)}<span class="sr"> ${{ ok: 'nothing found', flag: 'a risk signal', skip: 'not checked', busy: 'checking' }[c.state]}</span></li>`).join('')}</ul>`;

  // The headline for a shop that passes. It says what was done, not that the shop is safe: a check
  // looks for warning signs and can't promise a shop is honest (see the terms page).
  const PASS = (n) => `Passed all ${n} checks`;
  const signs = (n) => `${n} warning sign${n === 1 ? '' : 's'}`;

  // What the check found, in words: the headline, a line under it, a score, and the corner sign's
  // text. Kinds: known (one of the 30 big shops), none (nothing found), look, high.
  function verdict(kind, r = {}) {
    if (kind === 'known') return { tone: 'ok', status: 'Official site', sub: `The real ${r.domain || 'shop'}`, sign: 'Official site' };
    const items = summarize(r);
    const checked = items.filter((c) => c.state !== 'skip').length;
    const passed = items.filter((c) => c.state === 'ok').length;
    const n = r.count || (r.reasons || []).length || items.filter((c) => c.state === 'flag').length || 1;
    const score = `${passed}/${checked}`;
    if (kind === 'high') return { tone: 'high', status: 'High risk', sub: signs(n), score, sign: 'High risk' };
    if (kind === 'look') return { tone: 'look', status: signs(n), sub: 'Worth a closer look before you pay', score, sign: signs(n) };
    return { tone: 'ok', status: PASS(checked), sub: 'No scam signs found', score, sign: PASS(checked) };
  }

  // The panel for each moment. `r.domain` is the shop's address.
  function panel(kind, r = {}) {
    const head = (tone, status, sub = '', score = '') => `<div class="scan-head">${shield(tone, 44)}<div class="scan-t"><span class="scan-k">Shop check</span><b class="scan-status">${esc(status)}</b>${sub ? `<span class="scan-sub">${esc(sub)}</span>` : ''}</div>${score ? `<span class="scan-score"${score.includes('/') ? ` aria-label="${esc(score.replace('/', ' of '))} checks passed"` : ' aria-hidden="true"'}>${esc(score)}</span>` : ''}</div>`;
    if (kind === 'busy') {
      return `<div class="scan busy" data-check>${head('busy', 'Checking this shop…', 'Six things, on this computer')}${grid(CHECKS.map((c) => ({ ...c, state: 'busy' })))}</div>`;
    }
    if (kind === 'known') {
      // Nothing to check: the content script only runs here because the address is on the list.
      const v = verdict('known', r);
      return `<div class="scan known" data-check>${head('ok', v.status, v.sub)}
        <p class="scan-note">This is the real ${esc(r.domain)}, one of the 30 big UK shops Till Morning knows. Not a lookalike address.</p></div>`;
    }
    if (kind === 'trusted') {
      return `<div class="scan known" data-check>${head('ok', 'You trust this shop')}<p class="scan-note">You told Till Morning you trust ${esc(r.domain)}, so it doesn't warn you about it.</p></div>`;
    }
    if (kind === 'unreadable') {
      return `<div class="scan off" data-check>${head('off', "Couldn't read this shop yet")}<p class="scan-note">The page is showing a security check, or hasn't loaded.</p></div>`;
    }
    const items = summarize(r);
    const old = age(r.registered);
    const ageNote = r.lookupFailed ? " The registry didn't answer, so the site's age wasn't checked." : old ? ` Site age: ${old}.` : '';
    const limits = 'Checks look for warning signs. They can’t promise a shop is honest.';
    if (kind === 'high') {
      const v = verdict('high', r);
      return `<div class="scan high" data-check>${head('high', v.status, v.sub, v.score)}${grid(items, 'bad')}</div>`;
    }
    if (kind === 'look') {
      const v = verdict('look', r);
      const list = (r.reasons || []).map((x) => `<li>${esc(x)}</li>`).join('');
      return `<div class="scan look" data-check>${head('look', v.status, v.sub, v.score)}${grid(items)}
        <ul class="scan-why">${list}</ul>
        <p class="scan-note">Nothing else found. ${esc(limits)}${esc(ageNote)}</p>
        <button class="link" data-act="howto">How to check it yourself</button></div>`;
    }
    const v = verdict('none', r);
    return `<div class="scan ok" data-check>${head('ok', v.status, v.sub, v.score)}${grid(items)}
      <p class="scan-note">${esc(limits)}${esc(ageNote)}</p></div>`;
  }

  // The panel's look, shared by the card's shadow root and the pop-up. `D` is the display font.
  const css = (D = '"TM Fredoka", "Fredoka", ui-rounded, system-ui, sans-serif') => `
    .scan { margin-top: 12px; border-radius: 18px; padding: 10px 12px 11px; background: #1C2057; border: 1.5px solid #2A2F72; text-align: left; }
    .scan.ok, .scan.known { background: linear-gradient(180deg, rgba(94,233,181,.13), rgba(94,233,181,.05)); border-color: rgba(94,233,181,.38); }
    .scan.look { background: linear-gradient(180deg, rgba(255,201,77,.14), rgba(255,201,77,.05)); border-color: rgba(255,201,77,.42); }
    .scan.high { background: rgba(255,90,78,.10); border-color: rgba(255,143,120,.45); }
    .scan.busy { border-color: rgba(147,165,255,.45); }
    .scan-head { display: flex; align-items: center; gap: 11px; }
    .scan-t { flex: 1; min-width: 0; display: grid; line-height: 1.2; }
    .scan-k { font-size: 11.5px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: #8A8EC6; }
    .scan-status { font: 700 19px/1.15 ${D}; color: #F3F2FF; }
    .scan-sub { font-size: 13px; font-weight: 700; color: #C9CCF2; }
    .scan-score { flex: none; min-width: 46px; height: 34px; padding: 0 10px; border-radius: 99px; display: grid; place-items: center; font: 700 17px ${D};
      background: rgba(255,255,255,.08); color: #F3F2FF; animation: tmpop .55s cubic-bezier(.34,1.56,.64,1) .3s both; }
    .scan.ok .scan-score, .scan.known .scan-score { background: #5EE9B5; color: #0E2A22; box-shadow: 0 3px 0 #23966B; }
    .scan.look .scan-score { background: #FFC94D; color: #3A2600; box-shadow: 0 3px 0 #C9952A; }
    .scan.high .scan-score { background: #FF5A4E; color: #fff; box-shadow: 0 3px 0 #B23A30; }
    .scan.ok .scan-status, .scan.known .scan-status { color: #7DF0C6; }
    .scan.look .scan-status { color: #FFD46E; }
    .scan.high .scan-status { color: #FFB3A8; }
    .shield { flex: none; filter: drop-shadow(0 3px 0 rgba(0,0,0,.28)); }
    .scan.busy .shield { animation: tmscan 1.1s ease-in-out infinite; }
    .scan:not(.busy) .shield { animation: tmpop .55s cubic-bezier(.34,1.56,.64,1) both; }
    .scan-grid { list-style: none; margin: 9px 0 0; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
    .scan.known .scan-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .scan.known .scan-grid li { white-space: normal; line-height: 1.25; }
    .scan-grid li { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 5px 7px; border-radius: 11px; font-size: 12px; font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      background: rgba(255,255,255,.06); color: #C9CCF2; animation: tmtick .45s cubic-bezier(.34,1.56,.64,1) calc(var(--i) * 110ms) both; }
    .scan-grid .m { flex: none; width: 17px; height: 17px; border-radius: 50%; display: grid; place-items: center; font-size: 11px; font-weight: 900; line-height: 1; }
    .scan-grid .ok .m { background: #5EE9B5; color: #0E2A22; }
    .scan-grid .flag { background: rgba(255,201,77,.16); color: #FFE3A0; }
    .scan-grid .flag .m { background: #FFC94D; color: #3A2600; }
    .scan-grid .bad { background: rgba(255,90,78,.18); color: #FFC2B8; }
    .scan-grid .bad .m { background: #FF5A4E; color: #fff; }
    .scan-grid .skip .m { background: #3A3F86; color: #C9CCF2; }
    .scan-grid .busy { animation: tmshimmer 1.3s ease-in-out calc(var(--i) * 160ms) infinite; }
    .scan-grid .busy .m { border: 2.5px solid rgba(147,165,255,.35); border-top-color: #93A5FF; box-sizing: border-box; animation: tmspin .8s linear infinite; }
    .scan-grid .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .scan-why { margin: 8px 0 0; padding: 0; list-style: none; }
    .scan-why li { margin-top: 4px; font-size: 13.5px; font-weight: 600; color: #F3F2FF; }
    .scan-why li::before { content: "! "; color: #FFC94D; font-weight: 900; }
    .scan-note { margin: 7px 0 0; font-size: 12.5px; font-weight: 600; color: #B4B6E4; }
    @keyframes tmscan { 50% { transform: scale(1.08) rotate(-4deg); } }
    @keyframes tmspin { to { transform: rotate(360deg); } }
    @keyframes tmshimmer { 50% { background: rgba(147,165,255,.18); } }
    @keyframes tmtick { from { transform: scale(.7); opacity: 0; } }
    @keyframes tmpop { from { transform: scale(.5) rotate(-10deg); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .scan .shield, .scan-grid li, .scan-grid .busy .m { animation: none !important; } }
  `;

  TM.checks = { CHECKS, summarize, age, shield, verdict, panel, css };
})(typeof globalThis !== 'undefined' ? globalThis : this);
