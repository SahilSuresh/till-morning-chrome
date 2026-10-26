// The waiting room page. (Chrome blocks inline scripts on extension pages, so it lives here.)
// Waiting baskets get a big ticket with a live countdown; decided ones a small one below.
const { store, ticket, rules } = globalThis.TM;
const $ = (id) => document.getElementById(id);
let focused = false;

async function render() {
  const now = Date.now();
  const list = ticket.sortTickets(await store.parked());
  const open = list.filter((p) => p.status === 'waiting' || p.status === 'ready');
  const decided = list.filter((p) => p.status !== 'waiting' && p.status !== 'ready').slice(0, 20);

  $('waitbox').hidden = !open.length;
  $('list').innerHTML = open.map((p) => ticket.waitCard(p, now)).join('');
  $('donebox').hidden = !decided.length;
  $('done').innerHTML = decided.map((p) => ticket.ticket(p, { actions: false })).join('');
  $('empty').hidden = open.length > 0;

  // The summary: how many are waiting, what's on hold, when the next one is ready, and what you've
  // decided so far. It counts baskets, never money "saved".
  $('sum').hidden = !list.length;
  const ready = open.filter((p) => p.status === 'ready' || p.readyAt <= now);
  const held = open.reduce((a, p) => a + (typeof p.total === 'number' ? p.total : 0), 0);
  $('sumn').textContent = String(open.length);
  $('sumk').textContent = `${open.length === 1 ? 'basket' : 'baskets'} waiting${held ? ` · ${rules.money(Math.round(held * 100) / 100)} on hold` : ''}`;
  const next = open.filter((p) => !ready.includes(p)).sort((a, b) => a.readyAt - b.readyAt)[0];
  $('sumnext').textContent = ready.length
    ? `${ready.length} ready now. Open it or let it go.`
    : next ? `Next one is ready at ${rules.readyLabel(new Date(next.readyAt), new Date(now))}.` : 'All decided. Nice.';
  const n = (status) => list.filter((p) => p.status === status).length;
  $('stats').innerHTML = [['🌙', 'Parked', list.filter((p) => p.kind === 'park').length], ['🍃', 'Let go', n('let-go')], ['🛍️', 'Opened', n('opened')]]
    .map(([icon, k, v]) => `<span class="stat"><i aria-hidden="true">${icon}</i><b>${v}</b> ${k}</span>`).join('');

  // Opened from a notification: show that basket.
  const focus = !focused && location.hash && document.getElementById(`t-${location.hash.slice(1)}`);
  if (focus) {
    focused = true;
    focus.classList.add('focus');
    focus.scrollIntoView({ block: 'center' });
  }
}

$('list').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  b.disabled = true;
  if (b.dataset.act === 'letGo') {
    const card = b.closest('.wt');
    if (card) card.classList.add('going');
    await new Promise((r) => setTimeout(r, 260));
  }
  await chrome.runtime.sendMessage({ type: b.dataset.act, id: b.dataset.id });
  render();
});
chrome.storage.onChanged.addListener((changes) => { if (changes.parked) render(); });
setInterval(render, 30000); // the countdowns
render();
