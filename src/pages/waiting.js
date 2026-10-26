// The waiting room page. (Chrome blocks inline scripts on extension pages, so it lives here.)
const { store, ticket } = globalThis.TM;
async function render() {
  const list = ticket.sortTickets(await store.parked());
  document.getElementById('list').innerHTML = list.map((p) => ticket.ticket(p)).join('');
  document.getElementById('empty').hidden = list.length > 0;
  // Opened from a notification: show that basket.
  const focus = location.hash && document.getElementById(`t-${location.hash.slice(1)}`);
  if (focus) {
    focus.classList.add('focus');
    focus.scrollIntoView({ block: 'center' });
  }
}
document.getElementById('list').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  await chrome.runtime.sendMessage({ type: b.dataset.act, id: b.dataset.id });
  render();
});
chrome.storage.onChanged.addListener((changes) => { if (changes.parked) render(); });
render();
