// Till Morning for Chrome: the checkout card (from the Safari extension's content.js).
// On a shop's checkout page it reads the basket total from the page, on this computer only,
// and offers to park the basket till morning. Shown once per checkout page.
(() => {
  if (window.top !== window || window.__tillMorning) return;
  window.__tillMorning = true;

  const { reader, rules } = globalThis.TM;
  const host = location.hostname.replace(/^www\./, '').replace(/^m\./, '');
  const seenKey = () => `tm_seen_${location.pathname}`;

  const ask = (message) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (reply) => resolve(chrome.runtime.lastError ? null : reply));
      } catch (e) {
        resolve(null); // extension reloaded under the page
      }
    });

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // ---- The card --------------------------------------------------------------------------------
  const css = `
    :host { all: initial; }
    .dim { position: fixed; inset: 0; background: rgba(6,6,28,.45); z-index: 2147483646; animation: fade .25s ease-out; }
    .card { position: fixed; right: 20px; bottom: 20px; z-index: 2147483647; width: 360px; max-width: calc(100vw - 40px);
      max-height: calc(100vh - 40px); overflow: auto; box-sizing: border-box; background: #15183F; color: #F3F2FF;
      border: 1.5px solid #2E3374; border-radius: 24px; padding: 16px 18px; box-shadow: 0 20px 40px -12px rgba(0,0,0,.6);
      font: 500 15px/1.45 "Figtree", -apple-system, "Segoe UI", system-ui, sans-serif; animation: up .34s cubic-bezier(.2,.8,.2,1); }
    .brand { display: flex; align-items: center; gap: 8px; font-size: 12.5px; font-weight: 800; color: #8A8EC6; }
    .dot { width: 22px; height: 22px; border-radius: 7px; background: linear-gradient(135deg,#5B76FF,#4361FF); display: grid; place-items: center; color: #fff; font-size: 12px; }
    .x { margin-left: auto; background: none; border: 0; color: #8A8EC6; font-size: 18px; cursor: pointer; padding: 2px 6px; border-radius: 8px; }
    h2 { margin: 10px 0 0; font: 600 21px/1.15 "Fredoka", "SF Pro Rounded", ui-rounded, system-ui, sans-serif; }
    p { margin: 6px 0 0; color: #B4B6E4; font-size: 14.5px; }
    .rule { margin-top: 12px; background: #1C2057; border-radius: 18px; padding: 12px 14px; }
    .row { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
    .lab { font-size: 13.5px; color: #B4B6E4; font-weight: 700; }
    .big { font: 600 20px "Fredoka", ui-rounded, system-ui, sans-serif; color: #93A5FF; }
    .when { text-align: right; font-size: 13px; color: #B4B6E4; font-weight: 600; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .chip { background: #C4B5FD; color: #14163A; border-radius: 99px; padding: 3px 9px; font-size: 11.5px; font-weight: 800; }
    .note { margin-top: 10px; font-size: 13px; color: #B4B6E4; background: rgba(139,92,246,.18); border-radius: 12px; padding: 8px 10px; }
    button { font: inherit; border: 0; cursor: pointer; }
    button:focus-visible { outline: 2px solid #93A5FF; outline-offset: 2px; }
    .main { margin-top: 14px; width: 100%; padding: 12px; border-radius: 99px; background: linear-gradient(180deg,#5B76FF,#4361FF); color: #fff;
      font: 600 16px "Fredoka", ui-rounded, system-ui, sans-serif; box-shadow: 0 4px 0 #2A3BC0; }
    .main:active { transform: translateY(3px); box-shadow: 0 1px 0 #2A3BC0; }
    .second { margin-top: 10px; width: 100%; padding: 11px; border-radius: 99px; background: #1E2256; color: #F3F2FF; border: 1.5px solid #282C68;
      font: 600 15px "Fredoka", ui-rounded, system-ui, sans-serif; box-shadow: 0 3px 0 #282C68; }
    .ghost { margin-top: 8px; width: 100%; padding: 6px; background: transparent; color: #93A5FF; font-size: 14px; font-weight: 700; }
    .ghost[disabled] { color: #8A8EC6; cursor: default; }
    .fine { margin: 8px 0 0; font-size: 12px; color: #8A8EC6; text-align: center; }
    .done { text-align: center; }
    .moon { font-size: 40px; margin-top: 4px; }
    @keyframes up { from { transform: translateY(16px); opacity: .6; } }
    @keyframes fade { from { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .dim, .card { animation: none; } }
  `;

  let shown = false;

  async function show(total, items, payLater) {
    if (shown) return;
    shown = true;
    try { sessionStorage.setItem(seenKey(), '1'); } catch (e) { /* storage blocked */ }

    const w = (await ask({ type: 'wait', price: total, host })) || {};
    const root = document.createElement('div');
    root.setAttribute('data-till-morning', '');
    const shadow = root.attachShadow({ mode: 'closed' });
    const what = `${host} basket${items ? `, ${rules.items(items)}` : ''}`;
    const work = w.work ? ` That's about ${w.work} of your work.` : '';
    const ruleBox = w.waits
      ? `<div class="rule"><div class="row"><span class="lab">It waits</span><span class="big">${esc(w.waits)}</span></div>
           <div class="when">Ready ${esc(w.ready)}</div>
           <div class="chips">${(w.why || []).map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div></div>`
      : '';
    const later = payLater ? `<div class="note">${esc(payLater)} still counts: the whole ${rules.money(total)} is spent now.</div>` : '';
    const buttons = w.night
      ? `<button class="main" data-act="park">Park it till morning</button>
         <button class="second" data-act="close">Close</button>
         <button class="ghost" data-act="urgent">It's urgent</button>`
      : `<button class="main" data-act="park">Park the basket till morning</button>
         <button class="second" data-act="remind">Remind me in 1 hour</button>
         <button class="ghost" data-act="close">I planned this, carry on</button>`;

    shadow.innerHTML = `
      <style>${css}</style>
      <div class="dim"></div>
      <div class="card" role="dialog" aria-modal="true" aria-label="Till Morning at checkout">
        <div class="brand"><span class="dot">☾</span> Till Morning · ${esc(host)}<button class="x" data-act="close" aria-label="Close">×</button></div>
        <h2>${w.night ? "It's late. This can wait till morning." : "You're at checkout"}</h2>
        <p>${items ? `${rules.items(items)}, ` : ''}${rules.money(total)}.${esc(work)}${w.night ? ` Night lock is on until ${esc(w.nightEnds)}.` : ' Sleep on it?'}</p>
        ${ruleBox}${later}
        ${buttons}
        <p class="fine">Read on this page, on this computer. Nothing is sent anywhere.</p>
      </div>`;
    document.documentElement.appendChild(root);
    const card = shadow.querySelector('.card');
    // Escape closes the card wherever focus is (after "It's urgent" the button is disabled and
    // focus drops back to the page, outside the card).
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const close = () => { root.remove(); document.removeEventListener('keydown', onKey, true); };
    document.addEventListener('keydown', onKey, true);
    const done = (title, body) => {
      card.classList.add('done');
      card.innerHTML = `<div class="moon">🌙</div><h2>${esc(title)}</h2><p>${esc(body)}</p><button class="main" data-act="close">Close</button>`;
      card.querySelector('.main').focus();
    };

    shadow.addEventListener('click', async (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (e.target.classList.contains('dim')) return close();
      if (!act) return;
      if (act === 'close') return close();
      const payload = { price: total, items, host, url: location.href, what };
      if (act === 'park') {
        const r = await ask({ type: 'park', ...payload });
        return r && r.ok
          ? done('Parked. Sleep on it.', `Your basket stays in ${host}, and the checkout waits. It's in your waiting room till ${r.ready}. Morning-you gets the final say.`)
          : done("Couldn't park it", 'Reload the page and try again.');
      }
      if (act === 'remind') {
        const r = await ask({ type: 'remind', ...payload });
        return r && r.ok ? done("I'll ask again in an hour", `Your ${host} basket will be in a notification at ${r.ready}.`) : done("Couldn't set the reminder", 'Reload the page and try again.');
      }
      if (act === 'urgent') {
        // The slow door: 60 seconds, no telling off.
        const b = e.target.closest('button');
        b.disabled = true;
        let left = 60;
        const tick = () => {
          if (!b.isConnected) return;
          if (left <= 0) { b.disabled = false; b.dataset.act = 'close'; b.textContent = 'Carry on to checkout'; return; }
          b.textContent = `Take a minute: ${left} s`;
          left -= 1;
          setTimeout(tick, 1000);
        };
        tick();
      }
    });
    shadow.querySelector('.main').focus({ preventScroll: true });
  }

  // ---- Watching for checkout pages (also single-page shops) -----------------------------------
  function check() {
    if (shown) return;
    try { if (sessionStorage.getItem(seenKey())) return; } catch (e) { /* ignore */ }
    const text = document.body ? document.body.innerText || '' : '';
    const page = reader.readPage(location.href, text);
    if (page.kind !== 'checkout' || !page.total) return;
    show(page.total, page.items, page.payLater);
  }

  let lastUrl = location.href;
  setTimeout(check, 1200);
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      shown = false;
      setTimeout(check, 1200);
    }
  }, 1000);
  // Totals often load late on checkout pages; only re-check there, never on every shop page.
  let pending = 0;
  new MutationObserver(() => {
    if (shown || !reader.CHECKOUT_PATH.test(location.pathname + location.search)) return;
    clearTimeout(pending);
    pending = setTimeout(check, 800);
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
