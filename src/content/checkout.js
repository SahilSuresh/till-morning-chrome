// Till Morning for Chrome: the cards on shop pages (from the Safari extension's content.js).
// At checkout it reads the basket total from the page, on this computer only, and offers to park
// the basket till morning, or says plainly when the basket is over budget. On a thank-you page it
// counts the order once. The checkout card comes back on a refresh until you've decided; once it's
// closed, a small sign stays in the corner with what the shop check found. After the free week,
// without a plan, only the free shop check runs. In a no-buy month, a paused shop type gets the no-buy card instead; on the
// 30 big shops, an over-budget basket also gets "Take one out to fit" when one thing would do it.
(() => {
  if (window.top !== window || window.__tillMorning) return;
  window.__tillMorning = true;

  const { reader, rules, ledger } = globalThis.TM;
  const host = ledger.shopOf(location.hostname);
  const seenKey = (kind) => `tm_${kind}_${location.pathname}`;
  const seen = (kind) => { try { return !!sessionStorage.getItem(seenKey(kind)); } catch (e) { return false; } };
  const markSeen = (kind) => { try { sessionStorage.setItem(seenKey(kind), '1'); } catch (e) { /* storage blocked */ } };

  const ask = (message) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (reply) => resolve(chrome.runtime.lastError ? null : reply));
      } catch (e) {
        resolve(null); // extension reloaded under the page
      }
    });

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const { money, pounds } = rules;

  // ---- The card ----------------------------------------------------------------------------------
  const D = '"TM Fredoka", "Fredoka", "SF Pro Rounded", ui-rounded, system-ui, sans-serif';
  const css = `
    :host { all: initial; }
    .dim { position: fixed; inset: 0; background: rgba(6,6,28,.5); z-index: 2147483646; animation: fade .25s ease-out; }
    .card { position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; width: 368px; max-width: calc(100vw - 40px);
      max-height: calc(100vh - 40px); overflow: auto; scroll-padding-bottom: 150px; box-sizing: border-box; color: #F3F2FF;
      background: radial-gradient(1.2px 1.2px at 14% 12%, rgba(255,255,255,.7), transparent 60%), radial-gradient(1px 1px at 58% 7%, rgba(255,255,255,.5), transparent 60%),
        radial-gradient(1.3px 1.3px at 40% 20%, rgba(201,211,255,.55), transparent 60%),
        radial-gradient(130% 230px at 50% 0%, rgba(124,92,255,.38), transparent 72%), #14173F;
      border: 1.5px solid #2E3374; border-radius: 26px; padding: 16px 18px 14px;
      box-shadow: 0 6px 0 #0A0C26, 0 26px 50px -14px rgba(0,0,0,.7), inset 0 1px 0 rgba(255,255,255,.07);
      font: 500 15px/1.45 "TM Figtree", "Figtree", -apple-system, "Segoe UI", system-ui, sans-serif; -webkit-font-smoothing: antialiased;
      animation: up .5s cubic-bezier(.34,1.56,.64,1); }
    .card.alarm { border-color: rgba(255,143,120,.6); background: radial-gradient(130% 230px at 50% 0%, rgba(255,90,78,.32), transparent 72%), #1A1640;
      box-shadow: 0 6px 0 #3A1420, 0 26px 50px -14px rgba(0,0,0,.7), 0 0 0 4px rgba(255,90,78,.12); }
    .brand { display: flex; align-items: center; gap: 8px; font: 600 13.5px ${D}; color: #B4B6E4; letter-spacing: .01em; }
    .dot { width: 24px; height: 24px; flex: none; border-radius: 7px; background: linear-gradient(135deg,#5B76FF,#4361FF); box-shadow: 0 0 0 2px rgba(255,255,255,.9); }
    .x { margin-left: auto; background: rgba(255,255,255,.08); border: 0; color: #B4B6E4; font-size: 17px; line-height: 1; cursor: pointer; width: 28px; height: 28px; border-radius: 99px; display: grid; place-items: center; }
    .x:hover { background: rgba(255,255,255,.16); color: #fff; }
    .face { position: absolute; top: 50px; right: 14px; width: 74px; height: 74px; display: grid; place-items: center; pointer-events: none; }
    .face::before { content: ""; position: absolute; inset: -18%; border-radius: 50%; background: radial-gradient(closest-side, rgba(92,112,255,.55), rgba(139,92,246,.2) 58%, transparent); }
    .alarm .face::before { background: radial-gradient(closest-side, rgba(255,90,78,.5), rgba(255,143,120,.16) 58%, transparent); }
    .face svg { position: relative; animation: pop .6s cubic-bezier(.34,1.56,.64,1) .1s both, float 4.2s ease-in-out .8s infinite; }
    .has-face > h2:first-of-type { padding-right: 80px; min-height: 56px; }
    .x { position: relative; z-index: 1; }
    h2 { margin: 12px 0 0; font: 600 22px/1.15 ${D}; letter-spacing: -.01em; }
    p { margin: 6px 0 0; color: #B4B6E4; font-size: 14.5px; }
    .rule { margin-top: 12px; background: #1C2057; border: 1px solid #262A66; border-radius: 18px; padding: 12px 14px; }
    .row { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
    .row + .row { margin-top: 4px; }
    .lab { font-size: 13.5px; color: #B4B6E4; font-weight: 700; }
    .val { font: 600 17px ${D}; }
    .big { font: 700 22px ${D}; color: #93A5FF; }
    .when { text-align: right; font-size: 13px; color: #B4B6E4; font-weight: 700; }
    .small { font-size: 12.5px; color: #B4B6E4; font-weight: 700; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .chip { background: #C4B5FD; color: #14163A; border-radius: 99px; padding: 3px 10px; font-size: 12px; font-weight: 800; box-shadow: 0 2px 0 #8B6FE0; }
    .bar { position: relative; height: 10px; margin: 10px 0 6px; border-radius: 99px; background: #2A2F72; overflow: hidden; display: flex; box-shadow: inset 0 1px 2px rgba(0,0,0,.35); }
    .bar i { display: block; height: 100%; }
    .bar .spent { background: linear-gradient(90deg,#93A5FF,#C4B5FD); }
    .bar .basket { background: repeating-linear-gradient(45deg,#FF8A7A 0 5px,#E86A5A 5px 10px); }
    .bar.full .spent { background: linear-gradient(90deg,#FFC94D,#FF9E6A); }
    .pill { background: rgba(255,138,122,.18); color: #FFB3A8; border-radius: 99px; padding: 2px 9px; font-size: 12px; font-weight: 800; }
    .ok { color: #6EE7B7; }
    .note { margin-top: 10px; font-size: 13px; color: #B4B6E4; background: rgba(139,92,246,.18); border: 1px solid rgba(196,181,253,.25); border-radius: 14px; padding: 9px 11px; }
    .note b { color: #F3F2FF; }
    .plan .chip { background: #2E3374; color: #F3F2FF; box-shadow: none; }
    button { font: inherit; border: 0; cursor: pointer; }
    button:focus-visible { outline: 2.5px solid #93A5FF; outline-offset: 2px; }
    .main, .second { display: block; transition: transform .18s cubic-bezier(.34,1.56,.64,1), box-shadow .18s, filter .18s; }
    .main { margin-top: 14px; width: 100%; padding: 13px; border-radius: 99px; background: linear-gradient(180deg,#5B76FF,#4361FF); color: #fff;
      font: 600 17px ${D}; letter-spacing: .01em; box-shadow: 0 5px 0 #2A3BC0, 0 12px 24px -10px rgba(67,97,255,.8); }
    .main:hover, .second:hover { transform: translateY(-1px); filter: brightness(1.07); }
    .main:active { transform: translateY(4px); box-shadow: 0 1px 0 #2A3BC0; }
    .second { margin-top: 12px; width: 100%; padding: 11px; border-radius: 99px; background: #1E2256; color: #F3F2FF; border: 1.5px solid #282C68;
      font: 600 16px ${D}; box-shadow: 0 4px 0 #282C68; }
    .second:active { transform: translateY(3px); box-shadow: 0 1px 0 #282C68; }
    .ghost { margin-top: 8px; width: 100%; padding: 6px; background: transparent; color: #93A5FF; font-size: 14px; font-weight: 700; }
    .ghost:hover { color: #C9D3FF; text-decoration: underline; }
    .ghost[disabled] { color: #8A8EC6; cursor: default; text-decoration: none; }
    .fine { margin: 8px 0 0; font-size: 12px; color: #8A8EC6; text-align: center; }
    .fine.left { text-align: left; margin-top: 7px; }
    .reasons { margin: 6px 0 0; padding: 0; list-style: none; }
    .reasons li { display: flex; gap: 10px; margin-top: 8px; font-size: 14.5px; color: #F3F2FF; background: rgba(255,90,78,.08); border-radius: 12px; padding: 7px 10px; }
    .reasons .xx { flex: none; width: 20px; height: 20px; border-radius: 99px; background: #FF5A4E; color: #fff; display: grid; place-items: center; font-size: 11px; font-weight: 900; box-shadow: 0 0 0 2px rgba(255,255,255,.85); }
    .link { background: none; padding: 0; margin-top: 6px; color: #93A5FF; font-weight: 700; font-size: 13px; text-decoration: underline; }
    .main.danger { background: linear-gradient(180deg,#FF9E8A,#F0715A); box-shadow: 0 5px 0 #B84A36, 0 12px 24px -10px rgba(240,113,90,.8); color: #2A0E08; }
    .main.danger:active { box-shadow: 0 1px 0 #B84A36; }
    .voice { display: flex; align-items: center; gap: 10px; width: 100%; margin-top: 12px; padding: 8px 12px 8px 8px; border-radius: 18px; text-align: left; color: #F3F2FF;
      background: linear-gradient(180deg, rgba(124,77,255,.32), rgba(124,77,255,.16)); border: 1.5px solid rgba(196,181,253,.35); }
    .voice:hover { border-color: rgba(196,181,253,.7); }
    .voice .play { flex: none; width: 38px; height: 38px; border-radius: 50%; background: #fff; display: grid; place-items: center; box-shadow: 0 3px 0 #B9C2FF; }
    .voice .play svg { width: 15px; height: 15px; fill: #2C24A3; }
    .voice .pause, .voice.playing .go { display: none; }
    .voice.playing .pause { display: block; }
    .voice .vt { flex: 1; min-width: 0; }
    .voice small { display: block; font-size: 11.5px; font-weight: 800; color: rgba(255,255,255,.72); }
    .voice b { display: block; font-size: 14px; font-weight: 600; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .voice .wave { flex: none; display: flex; align-items: center; gap: 2px; height: 24px; }
    .voice .wave i { width: 3px; border-radius: 2px; background: rgba(196,181,253,.5); }
    .voice.playing .wave i { background: #FFE7A3; animation: wave .8s ease-in-out calc(var(--i) * 70ms) infinite alternate; }
    @keyframes wave { to { transform: scaleY(.35); } }
    .acts { position: sticky; bottom: -14px; margin: 0 -18px; padding: 2px 18px 18px; background: linear-gradient(rgba(20,23,63,0), #14173F 16px); z-index: 1; }
    .alarm .acts { background: linear-gradient(rgba(26,22,64,0), #1A1640 16px); }
    .card .scan.known .scan-note { display: none; }
    .card .scan.known { padding: 8px 12px; }
    .rule.tight { padding: 9px 14px 10px; }
    .rule.tight .lab .big { margin-left: 4px; font-size: 20px; }
    .rule.tight .chips { margin-top: 6px; }
    .note { margin-top: 8px; padding: 7px 11px; font-size: 12.5px; }
    .acts .fine { margin-top: 2px; font-size: 11px; }
    .worth { display: flex; align-items: center; gap: 11px; margin-top: 10px; padding: 9px 12px; border-radius: 18px; background: rgba(255,201,77,.11); border: 1.5px solid rgba(255,201,77,.42); }
    .worth i { flex: none; width: 34px; height: 34px; border-radius: 11px; display: grid; place-items: center; font-style: normal; font-size: 18px; background: rgba(255,201,77,.2); }
    .worth span { min-width: 0; display: grid; line-height: 1.3; }
    .worth b { font: 600 15.5px/1.2 ${D}; color: #FFE7A3; }
    .worth small { font-size: 12.5px; font-weight: 600; color: #B4B6E4; margin-top: 2px; }
    .facts { margin-top: 10px; border-radius: 16px; padding: 6px 12px 4px; background: rgba(147,165,255,.07); border: 1px solid #2A2F72; }
    .facts-h { font-size: 11px; font-weight: 800; color: #8A8EC6; letter-spacing: .02em; }
    .fact { display: flex; align-items: center; gap: 9px; padding: 5px 0; }
    .fact + .fact { border-top: 1px dashed #2E3374; }
    .fact i { flex: none; width: 26px; height: 26px; border-radius: 9px; display: grid; place-items: center; font-style: normal; font-size: 13.5px; background: #232868; box-shadow: 0 2px 0 #171A4A; }
    .fact span { min-width: 0; display: grid; line-height: 1.25; }
    .fact b { font-size: 13px; font-weight: 700; color: #F3F2FF; }
    .fact small { font-size: 11.5px; font-weight: 600; color: #8A8EC6; }
    .fit { margin-top: 12px; border-radius: 18px; padding: 11px 14px; background: rgba(255,201,77,.10); border: 1.5px solid rgba(255,201,77,.38); }
    .fit .lab { color: #FFC94D; }
    .fit p { margin-top: 4px; font-size: 14px; }
    .fit p b { color: #F3F2FF; }
    .types { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    .types span { border-radius: 99px; padding: 3px 10px; font-size: 12px; font-weight: 800; background: #1E2256; color: #8A8EC6; border: 1.5px solid #282C68; }
    .types span.on { background: #C4B5FD; color: #14163A; border-color: #C4B5FD; }
    .done { text-align: center; padding-top: 22px; }
    .done::before { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 150px; pointer-events: none;
      background: radial-gradient(3px 3px at 18% 30%, #FFD46E, transparent 70%), radial-gradient(2.5px 2.5px at 82% 24%, #C4B5FD, transparent 70%),
        radial-gradient(3px 3px at 72% 58%, #5EE9B5, transparent 70%), radial-gradient(2px 2px at 26% 66%, #93A5FF, transparent 70%),
        radial-gradient(2px 2px at 90% 70%, #FF8FA3, transparent 70%), radial-gradient(2.5px 2.5px at 10% 54%, #fff, transparent 70%); animation: fade .8s ease-out; }
    .done h2 { margin-top: 6px; }
    .moon { position: relative; display: inline-grid; place-items: center; width: 112px; height: 112px; }
    .moon::before { content: ""; position: absolute; inset: -10%; border-radius: 50%; background: radial-gradient(closest-side, rgba(92,112,255,.55), rgba(139,92,246,.2) 58%, transparent); }
    .moon svg { position: relative; animation: pop .65s cubic-bezier(.34,1.56,.64,1) both, float 4.2s ease-in-out .8s infinite; }
    .done .main { background: #fff; color: #2730C9; box-shadow: 0 5px 0 #B9C2FF, 0 12px 24px -10px rgba(255,255,255,.5); }
    @keyframes up { from { transform: translateY(24px) scale(.96); opacity: 0; } }
    @keyframes fade { from { opacity: 0; } }
    @keyframes pop { from { transform: scale(.4) rotate(-8deg); opacity: 0; } }
    @keyframes float { 50% { transform: translateY(-6px); } }
    @media (prefers-reduced-motion: reduce) { .dim, .card, .face svg, .moon svg, .done::before, .voice .wave i { animation: none !important; } .main, .second { transition: none; } }
  ` + (TM.checks ? TM.checks.css(D) : '');

  // Puts a card on the page in a closed shadow root, so the shop's styles and scripts can't reach it.
  // The app's fonts, added to the page once as data (see fonts() in the service worker), under names
  // no shop uses. Until they arrive, or if they can't, the card uses the system's rounded font.
  let fontsAsked = false;
  function loadFonts() {
    if (fontsAsked || typeof FontFace === 'undefined') return;
    fontsAsked = true;
    ask({ type: 'fonts' }).then((r) => {
      if (!r || !r.ok) return;
      for (const f of r.fonts) {
        try {
          const [family, , weight] = f.name.split('-');
          const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
          document.fonts.add(new FontFace(family === 'fredoka' ? 'TM Fredoka' : 'TM Figtree', bytes.buffer, { weight }));
        } catch (e) { /* the card keeps the system font */ }
      }
    });
  }

  // The mascot's face for each moment; the done screen's icon picks one too.
  const draw = (mood, size) => (TM.mascot ? TM.mascot(mood, { size }) : '');
  const face = (mood) => `<div class="face">${draw(mood, 74)}</div>`;
  const DONE_MOODS = { '🌙': 'sleepy', '✓': 'happy', '↩': 'calm' };

  function mount(html, { label, modal = true, onClose = () => {}, mood = 'calm' }) {
    loadFonts();
    const root = document.createElement('div');
    root.setAttribute('data-till-morning', '');
    const shadow = root.attachShadow({ mode: 'closed' });
    const LOGO = 'data:image/png;base64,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';
    const brand = (what = host) => `<div class="brand"><span class="dot" style="background:url(${LOGO}) center/cover,linear-gradient(135deg,#5B76FF,#4361FF)" aria-hidden="true"></span> Till Morning · ${esc(what)}<button class="x" data-act="close" aria-label="Close">×</button></div>`;
    shadow.innerHTML = `<style>${css}</style>${modal ? '<div class="dim"></div>' : ''}
      <div class="card has-face${mood === 'alarm' ? ' alarm' : ''}" role="dialog" ${modal ? 'aria-modal="true"' : ''} aria-label="${esc(label)}">${brand()}${face(mood)}${html}</div>`;
    document.documentElement.appendChild(root);
    const card = shadow.querySelector('.card');
    let closed = false;
    // Escape closes the card wherever focus is (after a slow door starts its button is disabled
    // and focus drops back to the page, outside the card).
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const close = () => {
      if (closed) return;
      closed = true;
      root.remove();
      document.removeEventListener('keydown', onKey, true);
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    // Back from the sign in the corner: the same card, as it was.
    const open = () => {
      if (!closed) return;
      closed = false;
      document.documentElement.appendChild(root);
      document.addEventListener('keydown', onKey, true);
      card.querySelector('.main')?.focus({ preventScroll: true });
    };
    // The end of a moment. After parking or saving a basket, the main button closes the shop's tab:
    // the checkout waits, and you walk away from it.
    const done = (title, body, icon = '🌙', { shut = false } = {}) => {
      card.classList.remove('has-face', 'alarm');
      card.classList.add('done');
      const buttons = shut
        ? '<button class="main" data-act="shut">Close the shop</button><button class="ghost" data-act="close">Stay on this page</button>'
        : '<button class="main" data-act="close">Close</button>';
      card.innerHTML = `<div class="moon">${draw(DONE_MOODS[icon] || 'happy', 96)}</div><h2>${esc(title)}</h2><p>${esc(body)}</p>${buttons}`;
      card.querySelector('.main').focus();
    };
    const on = (handlers) =>
      shadow.addEventListener('click', async (e) => {
        if (e.target.classList.contains('dim')) return close();
        const b = e.target.closest('[data-act]');
        if (!b) return;
        const act = b.dataset.act;
        if (act === 'close') return close();
        if (handlers[act]) return handlers[act](b);
        if (act === 'shut') return ask({ type: 'leave' });
        if (act === 'voice') return playNote(b);
      });
    // Swap what the card says, keeping the card where it is.
    let current = mood;
    const render = (inner, what, m = current) => {
      current = m;
      card.classList.remove('done');
      card.classList.add('has-face');
      card.classList.toggle('alarm', m === 'alarm');
      card.innerHTML = brand(what) + face(m) + inner;
    };
    return { shadow, card, close, open, done, on, render, isOpen: () => !closed };
  }

  // ---- The sign ----------------------------------------------------------------------------------
  // Once a checkout card is closed, a small sign stays in the corner of the page: Till Morning is
  // still there, with what the shop check found. Click it and the card comes back.
  const SIGN_CSS = `
    :host { all: initial; }
    .sign { position: fixed; right: 20px; bottom: 20px; z-index: 2147483646; display: flex; align-items: center; gap: 9px; max-width: calc(100vw - 40px);
      padding: 6px 16px 6px 8px; border-radius: 99px; border: 1.5px solid #2E3374; cursor: pointer; text-align: left;
      background: radial-gradient(120% 140% at 0% 0%, rgba(124,92,255,.35), transparent 60%), #14173F; color: #F3F2FF;
      box-shadow: 0 4px 0 #0A0C26, 0 14px 30px -10px rgba(0,0,0,.7); font: 600 14px/1.2 ${D};
      animation: up .45s cubic-bezier(.34,1.56,.64,1); transition: transform .18s cubic-bezier(.34,1.56,.64,1); }
    .sign:hover { transform: translateY(-2px); }
    .sign:focus-visible { outline: 2.5px solid #93A5FF; outline-offset: 2px; }
    .sign small { display: block; font: 800 10.5px/1.3 "TM Figtree", "Figtree", system-ui, sans-serif; letter-spacing: .08em; text-transform: uppercase; color: #8A8EC6; }
    .sign.ok b { color: #7DF0C6; } .sign.look b { color: #FFD46E; } .sign.high b { color: #FFB3A8; }
    .sign.high { border-color: rgba(255,143,120,.6); }
    .shield { flex: none; filter: drop-shadow(0 2px 0 rgba(0,0,0,.3)); }
    .sign.busy .shield { animation: tmscan 1.1s ease-in-out infinite; }
    @keyframes tmscan { 50% { transform: scale(1.08) rotate(-4deg); } }
    @keyframes up { from { transform: translateY(16px) scale(.9); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .sign, .sign .shield { animation: none; } }`;
  let sign = null;
  function hideSign() {
    if (sign) sign.root.remove();
    sign = null;
  }
  function showSign(state, onOpen) {
    hideSign();
    if (!TM.checks) return;
    const root = document.createElement('div');
    root.setAttribute('data-till-morning-sign', '');
    const shadow = root.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `<style>${SIGN_CSS}</style><button class="sign ${state.tone}" aria-label="Till Morning: ${esc(state.text)}. Open the card">${TM.checks.shield(state.tone, 26)}<span><small>Till Morning</small><b>${esc(state.text)}</b></span></button>`;
    shadow.querySelector('button').addEventListener('click', () => { hideSign(); onOpen(); });
    document.documentElement.appendChild(root);
    sign = { root, state, onOpen };
  }
  // The shop check finished while only the sign was showing: it says what was found.
  const updateSign = (state) => { if (sign) showSign(state, sign.onOpen); };
  const SIGNS = {
    busy: { tone: 'busy', text: 'Checking this shop…' },
    known: { tone: 'ok', text: 'Official site' },
    none: { tone: 'ok', text: 'Passed all 6 checks' },
    look: { tone: 'look', text: 'Warning signs' },
    high: { tone: 'high', text: 'High risk' },
    trusted: { tone: 'ok', text: 'You trust this shop' },
    unreadable: { tone: 'off', text: "Couldn't read this shop" },
  };

  // ---- A note from calm you -----------------------------------------------------------------------
  // Your own voice, recorded on the note page. The card shows it with a play button; it plays through
  // Web Audio from the bytes, so a shop's rules about media can't block it.
  const WAVE = Array.from({ length: 16 }, (_, i) => Math.round(6 + 16 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6))));
  const PLAY_ICON = '<svg class="go" viewBox="0 0 16 16"><path d="M4 2.6v10.8c0 .8.9 1.3 1.6.8l8-5.4c.6-.4.6-1.2 0-1.6l-8-5.4C4.9 1.3 4 1.8 4 2.6z"/></svg><svg class="pause" viewBox="0 0 16 16"><rect x="3" y="2" width="3.6" height="12" rx="1.2"/><rect x="9.4" y="2" width="3.6" height="12" rx="1.2"/></svg>';
  const voiceRow = (n) =>
    n
      ? `<button class="voice" data-act="voice" aria-label="Play your note from calm you"><span class="play" aria-hidden="true">${PLAY_ICON}</span>
          <span class="vt"><small>Your note from calm you</small><b>${n.text ? `“${esc(n.text)}”` : `${n.secs} seconds, in your own voice`}</b></span>
          <span class="wave" aria-hidden="true">${WAVE.map((h, i) => `<i style="height:${h}px;--i:${i}"></i>`).join('')}</span></button>`
      : '';
  let voice = null;
  async function playNote(button) {
    if (voice) return voice.stop();
    const r = await ask({ type: 'note', full: true });
    if (!r || !r.note || typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext();
    try {
      const bytes = Uint8Array.from(atob(r.note.data), (ch) => ch.charCodeAt(0));
      const src = ctx.createBufferSource();
      src.buffer = await ctx.decodeAudioData(bytes.buffer);
      src.connect(ctx.destination);
      const end = () => { voice = null; button.classList.remove('playing'); button.setAttribute('aria-label', 'Play your note from calm you'); ctx.close().catch(() => {}); };
      src.onended = end;
      voice = { stop: () => { try { src.stop(); } catch (e) { end(); } } };
      button.classList.add('playing');
      button.setAttribute('aria-label', 'Stop your note');
      src.start();
    } catch (e) {
      voice = null;
      ctx.close().catch(() => {});
    }
  }

  // The slow door: a minute, no telling off, then the button lets you through.
  function slowDoor(button, then = 'Carry on to checkout', act = 'through') {
    button.disabled = true;
    let left = 60;
    const tick = () => {
      if (!button.isConnected) return;
      if (left <= 0) { button.disabled = false; button.dataset.act = act; button.textContent = then; return; }
      button.textContent = `Take a minute: ${left} s`;
      left -= 1;
      setTimeout(tick, 1000);
    };
    tick();
  }

  // ---- The shop check ------------------------------------------------------------------------------
  // On the 30 big shops in the manifest there's nothing to check: the card says it's a known shop.
  // Anywhere else (when you've let Till Morning check every shop's checkout) it gathers the shop's
  // pages and asks the engine, and the card shows the six checks ticking off as it goes.
  const checkable = () => !ledger.bundled(location.hostname) && TM.snapshot && TM.scam;
  const panel = (kind, r) => (TM.checks ? TM.checks.panel(kind, r) : '');
  const knownPanel = () => panel('known', { domain: host });

  async function shopCheck() {
    try {
      const snapshot = await TM.snapshot.build({ kind: 'checkout' });
      return await ask({ type: 'scan', snapshot });
    } catch (e) {
      return null;
    }
  }

  // What the check found, as a panel for the card and as a sign for the corner.
  const checkRow = (r) => panel(r.level === 'look' ? 'look' : r.level === 'trusted' || r.level === 'unreadable' ? r.level : 'none', r);
  const signFor = (r) => {
    if (!(r && r.ok)) return SIGNS.unreadable;
    if (r.level === 'trusted' || r.level === 'unreadable') return SIGNS[r.level];
    const kind = r.level === 'high' || r.level === 'look' ? r.level : 'none';
    return { tone: kind === 'none' ? 'ok' : kind, text: TM.checks ? TM.checks.verdict(kind, r).sign : SIGNS[kind].text };
  };

  function scamCard(r) {
    const n = r.count || r.reasons.length;
    return `
      <h2>Hold on. This shop shows ${n} warning sign${n === 1 ? '' : 's'}.</h2>
      ${panel('high', r)}
      <ul class="reasons">${r.reasons.map((x) => `<li><span class="xx">✕</span><span>${esc(x)}</span></li>`).join('')}</ul>
      ${n > r.reasons.length ? `<button class="link" data-act="howto">and ${n - r.reasons.length} more</button>` : ''}
      <button class="main danger" data-act="leave">Leave this shop</button>
      <button class="second" data-act="howto">Show me how to check</button>
      <button class="ghost" data-act="trust">I trust this shop, carry on</button>
      <p class="fine">Warning signs, not proof. Checked on this computer.</p>`;
  }

  const scamActions = (r, c, afterTrust) => ({
    leave: () => (history.length > 1 ? history.back() : ask({ type: 'leave' })),
    howto: () => ask({ type: 'howto', domain: r.domain, reasons: r.all || r.reasons, level: r.level }),
    trust: async () => {
      await ask({ type: 'trust', domain: r.domain });
      afterTrust ? afterTrust() : c.close();
    },
  });

  // ---- At checkout ---------------------------------------------------------------------------------
  let shown = false;
  // A decision (parked, saved, reminded, "I planned this", or through the slow door) holds for this
  // checkout page in this tab: a refresh then shows only the sign. Until then the card comes back.
  const decide = () => markSeen('decided');

  async function showCheckout(page) {
    const { total, items, offers = [] } = page;
    shown = true;
    hideSign();
    const [answer, n] = await Promise.all([ask({ type: 'checkout', price: total, items, host }), ask({ type: 'note' })]);
    const w = answer || {};
    if (w.locked) return freeCheck();
    const m = w.meter;
    const over = w.over;
    const what = `${host} basket${items ? `, ${rules.items(items)}` : ''}`;
    // The price in hours of work, asked as a question: "Is it worth 1 h 20 min of your work?"
    const days = w.workHours >= 7 ? Math.max(1, Math.round(w.workHours / 7.5 * 2) / 2) : 0;
    const worth = w.work
      ? `<div class="worth"><i aria-hidden="true">⏳</i><span><b>Is ${money(total)} worth ${esc(w.work)} of your work?</b>
          <small>${items ? `${rules.items(items)} · ` : ''}${days ? `${days === 1 ? 'A whole working day' : `${days} working days`} at ${money(w.wage)} an hour` : `What you earn in that time at ${money(w.wage)} an hour`}</small></span></div>`
      : '';
    const nightLine = w.night ? ` Night lock is on until ${esc(w.nightEnds)}.` : '';
    // The shop offers pay-later; nobody has chosen it yet, so the note says "if".
    const how = offers.length === 1 && offers[0] === 'Pay in 3' ? 'pay in instalments' : `pay with ${offers.slice(0, 2).join(' or ')}`;
    const later = offers.length ? `<div class="note">If you ${esc(how)}, the whole ${money(total)} still counts as spent now.</div>` : '';
    const chips = `<div class="chips">${(w.why || []).map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>`;
    // Why the wait is that long, in words: a basket that would come back at night waits till your night ends.
    const nightMoved = (w.why || []).some((c) => /at night/.test(c));
    const whyNight = nightMoved ? `<p class="fine left">Nothing comes back during your night (${esc(w.nightFrom || '23:00')} to ${esc(w.nightEnds || '07:00')}), so you decide with a fresh head.</p>` : '';
    const parkLabel = `Park it till ${esc(String(w.ready || 'morning').replace(' today', ''))}`;
    // A few facts from your own log: this shop this month, how parked baskets here went, what's left
    // a day, what's still owed on pay-later. Worked out in the service worker.
    const facts = Array.isArray(w.facts) ? w.facts.slice(0, 2) : [];
    const factsBox = facts.length
      ? `<div class="facts" role="group" aria-label="From your own log"><div class="facts-h">From your own log</div>${facts.map((f) =>
        `<div class="fact" data-fact="${esc(f.key)}"><i aria-hidden="true">${esc(f.icon)}</i><span><b>${esc(f.text)}</b>${f.sub ? `<small>${esc(f.sub)}</small>` : ''}</span></div>`).join('')}</div>`
      : '';
    const calmYou = voiceRow(n && n.note);

    // "Take one out to fit": on the 30 big shops, read the basket's lines and find the one thing
    // whose price gets the basket under. Only when the lines add up to the total.
    let fit = null;
    let fitLines = null;
    if (over && !w.noBuy && ledger.bundled(location.hostname) && TM.lines) {
      try {
        fitLines = TM.lines.read(document, { total, items });
        fit = fitLines && ledger.fit(fitLines, over.by);
      } catch (e) {
        fit = null;
      }
    }

    let html;
    if (w.noBuy) {
      const nb = w.noBuy;
      html = `
        <h2>${esc(nb.type === 'Other' ? 'This shop' : nb.type)} is paused until ${esc(nb.until)}</h2>
        <p>${nb.setOn ? `You set this on ${esc(nb.setOn)}. ` : ''}This basket is ${pounds(total)}.</p>
        <div class="types">${ledger.NOBUY_TYPES.map((t) => `<span class="${nb.types.includes(t) ? 'on' : ''}">${esc(t === 'Other' ? 'Other shops' : t)}</span>`).join('')}</div>
        ${calmYou}
        <div class="acts"><button class="main" data-act="later">Save it for ${esc(nb.later)}</button>
        <button class="second" data-act="shut">Close the shop</button>
        <button class="ghost" data-act="essential">It's essential (60-second wait)</button></div>
        <p class="fine">${esc(nb.name)}, day ${nb.day} of ${nb.of}. Saved baskets come back in your waiting room on ${esc(nb.until)}.</p>`;
    } else if (over) {
      const monthly = over.kind === 'monthly';
      const b = m.budget.monthly;
      const pct = (v) => Math.max(0, Math.min(100, (v / b) * 100)).toFixed(1);
      const bar = monthly
        ? `<div class="bar"><i class="spent" style="width:${pct(m.spent)}%"></i><i class="basket" style="width:${(pct(m.spent + total) - pct(m.spent)).toFixed(1)}%"></i></div>
           <div class="row small"><span>${esc(m.month)}: ${money(m.spent)} of ${money(b)} spent</span><span class="pill">${money(over.by)} over</span></div>`
        : '';
      html = `
        <h2>${monthly ? `This basket is ${money(over.by)} over your budget` : `This basket is ${money(over.by)} over your ${money(over.cap)} limit per order`}</h2>
        <div class="rule">
          <div class="row"><span class="lab">This basket</span><span class="val">${pounds(total)}</span></div>
          <div class="row"><span class="lab">${monthly ? 'Budget left' : 'Your limit per order'}</span><span class="val">${pounds(monthly ? over.left : over.cap)}</span></div>
          ${bar}
        </div>
        ${fit ? fitBox(fit, monthly ? null : over.cap) : ''}
        <p>Are you sure you want to buy it? Sleeping on it costs nothing.${nightLine}</p>
        <div class="rule"><div class="row"><span class="lab">If you still want it</span><span class="when">Ready ${esc(w.ready || '')}</span></div>${chips}${whyNight}</div>
        ${factsBox}
        ${later}${calmYou}
        <div class="acts"><button class="main" data-act="park">${parkLabel}</button>
        <button class="second" data-act="back">Back to my basket</button>
        <button class="ghost" data-act="sure">Yes, I'm sure (60-second wait)</button></div>
        <p class="fine">Logged as "at checkout". It only counts once the order goes through.</p>`;
    } else {
      const left = m && m.budget.monthly > 0 && !facts.some((f) => f.key === 'budget') ? ` ${money(Math.max(0, m.budget.monthly - m.spent))} left of your ${money(m.budget.monthly)} for ${esc(m.month)}.` : '';
      const ruleBox = w.waits
        ? `<div class="rule tight"><div class="row"><span class="lab">It waits <b class="big">${esc(w.waits)}</b></span><span class="when">Ready ${esc(w.ready)}</span></div>${chips}</div>`
        : '';
      const buttons = w.night
        ? `<div class="acts"><button class="main" data-act="park">${parkLabel}</button>
           <button class="second" data-act="shut">Close the shop</button>
           <button class="ghost" data-act="urgent">It's urgent</button></div>`
        : `<div class="acts"><button class="main" data-act="park">${parkLabel}</button>
           <button class="second" data-act="remind">Remind me in 1 hour</button>
           <button class="ghost" data-act="planned">I planned this, carry on</button></div>`;
      html = `
        <h2>${w.night ? "It's late. This can wait till morning." : "You're at checkout"}</h2>
        ${worth ? '' : `<p>${items ? `${rules.items(items)}, ` : ''}${money(total)}.${w.night ? nightLine : ' Sleep on it?'}${left}</p>`}
        ${worth}${ruleBox}${factsBox}${later}${calmYou}
        ${buttons.replace(/<\/div>$/, '<p class="fine">Read on this page, on this computer. Nothing is sent anywhere.</p></div>')}`;
    }

    // What happened at an over-budget (or no-buy) check goes in the report: parked, back, or went
    // ahead. Closing the card logs "back"; an answer given after opening it again from the sign
    // replaces that, under the same id.
    const momentId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let logged = null;
    const record = (o) => {
      if (!w.noBuy && !over) return;
      if ((logged && logged !== 'back') || (logged === 'back' && o === 'back')) return;
      logged = o;
      if (w.noBuy) ask({ type: 'moment', id: momentId, kind: 'nobuy', host, total, outcome: o === 'back' ? 'closed' : o });
      else ask({ type: 'moment', id: momentId, host, total, by: over.by, outcome: o });
    };
    const checking = checkable();
    // The shop check looks the shop's address up at its registry, so "nothing is sent" stops being true.
    if (checking) html = html.replace('Nothing is sent anywhere.', "Only the shop's web address is looked up.");
    const withCheck = (row) => html.replace('</h2>', `</h2>${row}`);
    const mood = w.noBuy || w.night ? 'sleepy' : over ? 'hmm' : 'calm';
    let check = null;
    let signNow = checking ? SIGNS.busy : SIGNS.known;
    const rowNow = () => (check ? (check.level === 'high' ? '' : checkRow(check)) : checking ? panel('busy') : knownPanel());
    const c = mount(withCheck(rowNow()), {
      label: 'Till Morning at checkout',
      mood,
      onClose: () => { record('back'); showSign(signNow, () => c.open()); },
    });
    const payload = { price: total, items, host, url: location.href, what };
    const backToBasket = () => { c.render(withCheck(rowNow()), undefined, mood); c.shadow.querySelector('.main').focus({ preventScroll: true }); };
    const decided = (then) => { decide(); then(); };
    c.on({
      leave: () => (history.length > 1 ? history.back() : ask({ type: 'leave' })),
      howto: () => check && ask({ type: 'howto', domain: check.domain, reasons: check.all || check.reasons, level: check.level }),
      trust: async () => {
        const domain = check ? check.domain : host;
        await ask({ type: 'trust', domain });
        check = { ok: true, level: 'trusted', domain };
        signNow = SIGNS.trusted;
        backToBasket();
      },
      park: async () => {
        record('parked');
        const r = await ask({ type: 'park', ...payload });
        if (!(r && r.ok)) return c.done("Couldn't park it", 'Reload the page and try again.');
        decided(() => c.done('Parked. Sleep on it.', `Your basket stays in ${host}, and the checkout waits. It's in your waiting room till ${r.ready}. Morning-you gets the final say.`, '🌙', { shut: true }));
      },
      remind: async () => {
        const r = await ask({ type: 'remind', ...payload });
        if (!(r && r.ok)) return c.done("Couldn't set the reminder", 'Reload the page and try again.');
        decided(() => c.done("I'll ask again in an hour", `Your ${host} basket will be in a notification at ${r.ready}.`, '🌙', { shut: true }));
      },
      back: () => { record('back'); c.close(); },
      shut: () => { record('back'); ask({ type: 'leave' }); },
      later: async () => {
        record('saved');
        const r = await ask({ type: 'saveForLater', ...payload });
        if (!(r && r.ok)) return c.done("Couldn't save it", 'Reload the page and try again.');
        decided(() => c.done(`Saved for ${w.noBuy.later}`, `Your basket stays in ${host}. It's in your waiting room and comes back on ${r.ready}.`, '🌙', { shut: true }));
      },
      planned: () => decided(() => c.close()),
      essential: (b) => slowDoor(b, 'Carry on to checkout', 'through-essential'),
      'through-essential': () => { record('essential'); decided(() => c.close()); },
      fit: () => {
        record('fit');
        c.close();
        showFit(fit, fitLines[fit.index].el);
      },
      urgent: (b) => slowDoor(b, 'Carry on to checkout', 'through-urgent'),
      'through-urgent': () => decided(() => c.close()),
      sure: (b) => slowDoor(b, 'Carry on to checkout', 'through'),
      through: () => { record('sure'); decided(() => c.close()); },
    });
    c.shadow.querySelector('.main').focus({ preventScroll: true });

    if (!checking) return;
    const r = await shopCheck();
    check = r && r.ok ? r : { ok: true, level: 'unreadable', domain: host };
    signNow = signFor(check);
    if (check.level === 'high') {
      // A likely scam matters more than the basket: the warning takes over the card, or comes back
      // if the card was already closed.
      if (c.isOpen()) {
        c.render(scamCard(check), 'shop check', 'alarm');
        c.shadow.querySelector('.main').focus({ preventScroll: true });
      } else {
        hideSign();
        showScam(check);
      }
      return;
    }
    updateSign(signNow);
    const row = c.shadow.querySelector('[data-check]');
    if (row) row.outerHTML = checkRow(check);
  }

  // After a decision on this page, a refresh shows only the sign, with a fresh shop check (a likely
  // scam still gets its warning). Clicking the sign brings the card back.
  async function quietCheckout(page) {
    shown = true;
    const again = () => showCheckout(page);
    if (!checkable()) return showSign(SIGNS.known, again);
    showSign(SIGNS.busy, again);
    const r = await shopCheck();
    if (r && r.ok && r.level === 'high') {
      hideSign();
      return showScam(r);
    }
    updateSign(signFor(r));
  }

  // ---- Take one out to fit -------------------------------------------------------------------------
  function fitBox(f, cap) {
    const one = f.qty > 1 ? 'one ' : '';
    const fits = cap ? `fits your ${money(cap)} limit` : 'fits your budget';
    const spare = f.under > 0 ? `, with ${money(f.under)} to spare` : '';
    return `<div class="fit">
        <div class="row"><span class="lab">Take one out to fit</span></div>
        <p>Without ${one}<b>${esc(f.name)}</b> (${pounds(f.each)}), this basket ${fits}${spare}.</p>
        <button class="link" data-act="fit">Show me which one</button>
        <p class="small">You take it out yourself. Delivery can change if the basket gets smaller.</p>
      </div>`;
  }

  // Rings the line in the shop's own basket. If the shopper goes back to the basket page, the same
  // line is ringed there too (once, within half an hour, in this tab).
  const FIT_KEY = 'tm_fit';
  function showFit(f, el) {
    const label = `Take ${f.qty > 1 ? 'one of these' : 'this one'} out to fit: <b>${esc(pounds(f.each))}</b>`;
    TM.lines.highlight(el, label);
    try { sessionStorage.setItem(FIT_KEY, JSON.stringify({ name: f.name, each: f.each, qty: f.qty, at: Date.now(), from: location.pathname })); } catch (e) { /* storage blocked */ }
  }
  function fitElsewhere() {
    if (!TM.lines) return;
    let f = null;
    try { f = JSON.parse(sessionStorage.getItem(FIT_KEY) || 'null'); } catch (e) { return; }
    if (!f || Date.now() - f.at > 30 * 60 * 1000 || f.from === location.pathname) return;
    const line = TM.lines.find(document, f.name);
    if (!line) return;
    try { sessionStorage.removeItem(FIT_KEY); } catch (e) { /* ignore */ }
    TM.lines.highlight(line.el, `Take ${f.qty > 1 ? 'one of these' : 'this one'} out to fit: <b>${esc(pounds(f.each))}</b>`);
  }

  // The free shop check, after the free week without a plan: a small card that checks the shop. A
  // warning stays until you choose; anything else steps aside to the sign after 10 seconds. On the
  // 30 big shops there's nothing to check, so there's only the sign.
  const QUESTION = '<h2>Is this shop legit?</h2>';
  const PLANS = '<button class="link" data-act="plans">The pause is off. See plans</button>';
  async function freeCheck() {
    if (!checkable()) {
      const openKnown = () => {
        const k = mount(`${QUESTION}${knownPanel()}${PLANS}`, { label: 'Till Morning shop check', modal: false, mood: 'happy', onClose: () => showSign(SIGNS.known, openKnown) });
        k.on({ plans: () => ask({ type: 'openPlan' }) });
      };
      return showSign(SIGNS.known, openKnown);
    }
    let state = SIGNS.busy;
    const c = mount(`${QUESTION}${panel('busy')}`, { label: 'Till Morning shop check', modal: false, onClose: () => showSign(state, () => c.open()) });
    const r = await shopCheck();
    const res = r && r.ok ? r : { ok: true, level: 'unreadable', domain: host };
    state = signFor(res);
    const trusted = () => { state = SIGNS.trusted; c.close(); };
    if (res.level === 'high') {
      c.render(scamCard(res), 'shop check', 'alarm');
      c.on(scamActions(res, c, trusted));
      if (!c.isOpen()) { hideSign(); c.open(); }
      c.shadow.querySelector('.main').focus({ preventScroll: true });
      return;
    }
    c.render(`${QUESTION}${checkRow(res)}${PLANS}`, 'shop check', res.level === 'look' ? 'hmm' : 'happy');
    c.on({ ...scamActions(res, c, trusted), plans: () => ask({ type: 'openPlan' }) });
    if (!c.isOpen()) return updateSign(state);
    if (res.level !== 'look') {
      let touched = false;
      c.card.addEventListener('pointerenter', () => { touched = true; });
      c.card.addEventListener('focusin', () => { touched = true; });
      setTimeout(() => { if (!touched) c.close(); }, 10000);
    }
  }

  // The warning on its own, when the checkout card was closed before the check finished.
  function showScam(r) {
    let state = SIGNS.high;
    const c = mount(scamCard(r), { label: 'Till Morning shop check', mood: 'alarm', onClose: () => showSign(state, () => c.open()) });
    c.render(scamCard(r), 'shop check', 'alarm');
    c.on(scamActions(r, c, () => { state = SIGNS.trusted; c.close(); }));
    c.shadow.querySelector('.main').focus({ preventScroll: true });
  }

  // ---- On a thank-you page: count the order ---------------------------------------------------------
  let orderTries = 0;

  async function countOrder({ total, items, payLater, ref }) {
    if (orderTries++ >= 5) return;
    const r = await ask({ type: 'order', host, total, items, payLater, ref: ref ? ledger.tag(`${host}:${ref}`) : null });
    if (!r) return;
    if (!r.ok) {
      if (r.reason === 'already-counted' || r.reason === 'locked') { shown = true; markSeen('order'); }
      return; // no total yet: try again when the page changes
    }
    shown = true;
    markSeen('order');
    const o = r.order;
    const m = r.meter;
    const b = m.budget.monthly;
    let meterHtml;
    if (b > 0) {
      const left = b - m.spent;
      meterHtml = `<div class="rule">
          <div class="row"><span class="lab">${esc(m.month)} budget</span><span class="val">${money(m.spent)} of ${money(b)}</span></div>
          <div class="bar${left < 0 ? ' full' : ''}"><i class="spent" style="width:${Math.min(100, (m.spent / b) * 100).toFixed(1)}%"></i></div>
          <div class="row small"><span>${left >= 0 ? `${money(left)} left` : `${money(-left)} over`}</span><span>${esc(m.resets)}</span></div>
        </div>`;
    } else {
      meterHtml = `<p>${esc(m.month)} so far: ${money(m.spent)}.</p>`;
    }
    const plan = o.plan
      ? `<div class="note">Paid with <b>${esc(o.payLater)}</b>. The whole ${money(o.total)} counts now.
           <div class="chips plan">${o.plan.map((i, n) => `<span class="chip">${pounds(i.amount)} ${n === 0 ? 'today' : esc(ledger.dayLabel(i.due))}</span>`).join('')}</div>
           <div style="margin-top:6px">Still to pay later: <b>${pounds(r.stillToPay.amount)}</b> across ${r.stillToPay.plans} plan${r.stillToPay.plans === 1 ? '' : 's'}</div></div>`
      : '';
    const html = `
      <h2><span class="ok">✓</span> ${money(o.total)} counted for ${esc(m.month)}</h2>
      ${meterHtml}${plan}
      <button class="main" data-act="close">Looks right</button>
      <button class="second" data-act="not">Not an order</button>
      ${o.plan ? `<button class="ghost" data-act="full">I paid in full, not with ${esc(o.payLater)}</button>` : ''}
      <p class="fine">Read from this page, on this computer.${o.plan ? ` Dates are about right; ${esc(o.payLater)}'s app has the exact ones.` : ''}</p>`;
    const c = mount(html, { label: 'Till Morning: order counted', modal: false, mood: 'happy' });
    c.on({
      not: async () => {
        const f = await ask({ type: 'fixOrder', id: o.id, status: 'not-order' });
        if (f && f.ok) c.done('Taken off', "It won't count. If you did buy it, add it in the spending report.", '↩');
      },
      full: async () => {
        const f = await ask({ type: 'fixOrder', id: o.id, full: true });
        if (f && f.ok) c.done('Paid in full', `${money(o.total)} still counts, with nothing left to pay.`, '✓');
      },
    });
  }

  // ---- Watching for checkout and thank-you pages (also single-page shops) --------------------------
  function check() {
    if (shown) return;
    if (ledger.bundled(location.hostname)) fitElsewhere();
    const text = document.body ? document.body.innerText || '' : '';
    const page = reader.readPage(location.href, text);
    if (page.kind === 'confirmation') {
      if (!seen('order')) countOrder(page);
      return;
    }
    if (page.kind !== 'checkout' || !page.total) return;
    if (seen('decided')) quietCheckout(page);
    else showCheckout(page);
  }

  let lastUrl = location.href;
  setTimeout(check, 1200);
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      shown = false;
      hideSign();
      orderTries = 0;
      setTimeout(check, 1200);
    }
  }, 1000);
  // Totals often load late; only re-check on checkout and order pages, never on every shop page.
  let pending = 0;
  new MutationObserver(() => {
    const where = location.pathname + location.search;
    if (shown || !(reader.CHECKOUT_PATH.test(where) || reader.CONFIRM_PATH.test(where))) return;
    clearTimeout(pending);
    pending = setTimeout(check, 800);
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
