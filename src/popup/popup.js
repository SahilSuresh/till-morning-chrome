// Toolbar pop-up: the waiting room at a glance, plus the two settings people change most.
const { store, ticket } = globalThis.TM;

async function render() {
  const list = ticket.sortTickets(await store.parked());
  const waiting = list.filter((p) => p.status === 'waiting' || p.status === 'ready');
  document.getElementById('count').textContent = waiting.length ? `${waiting.length} waiting` : '';
  document.getElementById('list').innerHTML = list.slice(0, 3).map((p) => ticket.ticket(p)).join('');
  document.getElementById('empty').hidden = list.length > 0;
  const s = await store.settings();
  document.getElementById('night').checked = s.nightLock.on;
  document.getElementById('wage').value = s.wage;
}

document.getElementById('list').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  await chrome.runtime.sendMessage({ type: b.dataset.act, id: b.dataset.id });
  render();
});
document.getElementById('night').addEventListener('change', async (e) => {
  const s = await store.settings();
  store.saveSettings({ nightLock: { ...s.nightLock, on: e.target.checked } });
});
document.getElementById('wage').addEventListener('change', (e) => {
  const v = parseFloat(e.target.value);
  if (v > 0) store.saveSettings({ wage: v });
});

render();
