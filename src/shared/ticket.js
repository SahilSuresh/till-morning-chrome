// Draws waiting-room tickets for the popup and the waiting room page.
(function (root) {
  const TM = (root.TM = root.TM || {});
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function ticket(p, { actions = true } = {}) {
    const { rules } = TM;
    const price = typeof p.total === 'number' ? ` · ${rules.money(p.total)}` : '';
    const when = new Date(p.parkedAt);
    const parked = `${p.kind === 'remind' ? 'reminder set' : 'parked'} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}${p.items ? ` · ${rules.items(p.items)}` : ''}`;
    const done = p.status === 'opened' || p.status === 'let-go';
    let stub;
    if (p.status === 'let-go') stub = 'Slept<br>on it';
    else if (p.status === 'opened') stub = 'Opened';
    else if (p.status === 'ready' || p.readyAt <= Date.now()) stub = `Ready now${actions ? `<button data-act="open" data-id="${esc(p.id)}">Open</button><button data-act="letGo" data-id="${esc(p.id)}">Let it go</button>` : ''}`;
    else stub = esc(rules.readyLabel(new Date(p.readyAt)).replace(' today', '')).replace(' tomorrow', '<br>tomorrow');
    return `<div class="ticket${done ? ' done' : ''}" id="t-${esc(p.id)}"><div class="main"><b>${esc(p.host)}${price}</b><span>${esc(parked)}</span></div><div class="stub">${stub}</div></div>`;
  }

  // Waiting first (soonest ready on top), then decided ones, newest first.
  function sortTickets(list) {
    const open = list.filter((p) => p.status === 'waiting' || p.status === 'ready').sort((a, b) => a.readyAt - b.readyAt);
    const decided = list.filter((p) => p.status !== 'waiting' && p.status !== 'ready').sort((a, b) => (b.decidedAt || 0) - (a.decidedAt || 0));
    return [...open, ...decided];
  }

  // Why a basket waits as long as it does: kept with the basket since 0.8.0, worked out again for
  // older ones from its price and when it was parked.
  function whyFor(p) {
    if (Array.isArray(p.why) && p.why.length) return p.why;
    if (p.reason === 'nobuy') return ['Saved till your no-buy month ends'];
    if (p.kind === 'remind') return ['You asked for a reminder in 1 hour'];
    const { rules } = TM;
    // Only baskets parked before 0.8.0 get here, and their night was 22:00 to 08:00.
    return rules.wait({ band: typeof p.total === 'number' ? 'exact' : 'unsure', price: p.total, now: new Date(p.parkedAt), night: { from: 22, to: 8 } }).why;
  }

  const TINTS = ['#FF8FA3', '#FFC94D', '#93A5FF', '#C4B5FD', '#5EE9B5', '#FFAB98'];
  const tint = (host) => TINTS[[...String(host)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7) % TINTS.length];
  const hm = (t) => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  // The waiting room's big ticket for a basket still waiting or ready: what it is, a countdown with a
  // bar that fills as the wait goes by, why it waits that long, and what you can do now. You can let
  // a basket go at any time; it opens once it's ready.
  // `note` is your note from calm you ({ text, secs }) when you've recorded one: a ready basket shows it
  // as a strip to play before you decide, a waiting one as a small button.
  const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="go" d="M8 5.5v13l11-6.5z"/><path class="stop" d="M7 6h3.6v12H7zM13.4 6H17v12h-3.6z"/></svg>';
  function waitCard(p, now = Date.now(), { note = null } = {}) {
    const { rules } = TM;
    const ready = p.status === 'ready' || p.readyAt <= now;
    const span = Math.max(1, p.readyAt - p.parkedAt);
    const done = ready ? 100 : Math.max(2, Math.min(100, ((now - p.parkedAt) / span) * 100));
    const label = rules.readyLabel(new Date(p.readyAt), new Date(now));
    const [time, ...day] = label.split(' ');
    const sub = [p.items ? rules.items(p.items) : '', `${p.kind === 'remind' ? 'reminder set' : 'parked'} ${hm(p.parkedAt)}`].filter(Boolean).join(' · ');
    const acts = ready
      ? `<button class="go" data-act="open" data-id="${esc(p.id)}">Open the basket</button><button data-act="letGo" data-id="${esc(p.id)}">Let it go</button>`
      : `<button data-act="letGo" data-id="${esc(p.id)}">Let it go now</button>${note ? `<button class="wt-note" data-act="voice" aria-label="Play your note from calm you">${PLAY} Your note</button>` : ''}`;
    const words = note ? (note.text ? `“${note.text}”` : `${note.secs} seconds, in your own voice`) : '';
    const voice = ready && note
      ? `<button class="wt-voice" data-act="voice" aria-label="Play your note from calm you"><span class="wt-play">${PLAY}</span>
          <span class="wt-vt"><small>Before you decide, hear your note</small><b>${esc(words)}</b></span>
          <span class="wt-wave" aria-hidden="true">${[8, 14, 20, 12, 18, 9, 15, 11].map((h, i) => `<i style="height:${h}px;--i:${i}"></i>`).join('')}</span></button>`
      : '';
    return `<article class="wt${ready ? ' ready' : ''}" id="t-${esc(p.id)}" style="--tint:${tint(p.host)}">
      <div class="wt-main">
        <div class="wt-top"><span class="wt-ico" aria-hidden="true">${esc(String(p.host || '?').replace(/^www\./, '').charAt(0).toUpperCase())}</span>
          <div class="wt-who"><b>${esc(p.host)}</b><span>${esc(sub)}</span></div>
          ${typeof p.total === 'number' ? `<b class="wt-amt">${esc(rules.money(p.total))}</b>` : ''}</div>
        <div class="wt-count">${ready ? '<b>Ready now</b><span>Still want it? Your call.</span>' : `<b>${esc(rules.duration(p.readyAt - now))}</b><span>to go</span>`}</div>
        <div class="wt-bar" role="progressbar" aria-label="Wait so far" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(done)}"><i style="width:${done.toFixed(1)}%"></i></div>
        <ul class="wt-why" aria-label="Why it waits">${whyFor(p).map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
        ${voice}<div class="wt-acts">${acts}</div>
      </div>
      <div class="wt-stub">${ready ? '<span class="wt-sun" aria-hidden="true">☀️</span><b>Ready</b>' : `<span class="wt-sun" aria-hidden="true">🌙</span><b>${esc(time)}</b><span>${esc(day.join(' ') || 'today')}</span>`}</div>
    </article>`;
  }

  TM.ticket = { ticket, sortTickets, waitCard, whyFor, esc };
})(typeof globalThis !== 'undefined' ? globalThis : this);
