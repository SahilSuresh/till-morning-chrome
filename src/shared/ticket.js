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

  TM.ticket = { ticket, sortTickets, esc };
})(typeof globalThis !== 'undefined' ? globalThis : this);
