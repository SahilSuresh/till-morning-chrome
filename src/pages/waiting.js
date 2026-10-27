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

  // Your note from calm you, if you've recorded one: playable on each waiting basket.
  const { note: saved } = await chrome.storage.local.get('note');
  note = saved && saved.data ? saved : null;
  const words = note ? { text: note.text || '', secs: note.secs } : null;
  if (voice && !note) voice.stop();
  $('waitbox').hidden = !open.length;
  $('list').innerHTML = open.map((p) => ticket.waitCard(p, now, { note: words })).join('');
  if (voice) voice.mark(); // the countdowns redraw every 30 s; a note that's playing keeps playing
  $('donebox').hidden = !decided.length;
  $('done').innerHTML = decided.map((p) => ticket.ticket(p, { actions: false })).join('');
  $('empty').hidden = open.length > 0;
  const { nightLock } = await store.settings();
  $('nightline').firstChild.textContent = `Nothing comes back during your night (${rules.hh(nightLock.from)} to ${rules.hh(nightLock.to)}), so you decide with a fresh head. Your basket stays in the shop meanwhile. `;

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

// Plays your note; pressing again (or another basket's button) stops it.
let note = null;
let voice = null;
function playNote(button) {
  const card = button.closest('.wt');
  const where = `#${card ? card.id : ''} .${button.className.split(' ')[0]}`;
  const same = voice && voice.where === where;
  if (voice) voice.stop();
  if (same || !note) return;
  const audio = new Audio(`data:${note.mime || 'audio/webm'};base64,${note.data}`);
  const find = () => document.querySelector(where);
  const show = (on) => {
    const b = find();
    if (!b) return;
    b.classList.toggle('playing', on);
    b.setAttribute('aria-label', on ? 'Stop your note' : 'Play your note from calm you');
  };
  const end = () => { show(false); if (voice && voice.audio === audio) voice = null; };
  voice = { where, audio, mark: () => show(true), stop: () => { audio.pause(); end(); } };
  audio.onended = end;
  show(true);
  audio.play().catch(end);
}

$('list').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  if (b.dataset.act === 'voice') return playNote(b);
  if (voice) voice.stop();
  b.disabled = true;
  if (b.dataset.act === 'letGo') {
    const card = b.closest('.wt');
    if (card) card.classList.add('going');
    await new Promise((r) => setTimeout(r, 260));
  }
  await chrome.runtime.sendMessage({ type: b.dataset.act, id: b.dataset.id });
  render();
});
chrome.storage.onChanged.addListener((changes) => { if (changes.parked || changes.note) render(); });
setInterval(render, 30000); // the countdowns
render();
