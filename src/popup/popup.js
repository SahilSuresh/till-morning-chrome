// Toolbar pop-up: the waiting room at a glance, plus the two settings people change most.
const { store, ticket, ledger, rules } = globalThis.TM;

// The month so far: spent, the budget if there is one, and what's left.
async function renderMeter(s) {
  const month = ledger.month(new Date(), s.budget.payday);
  const spent = ledger.spent(await store.list('orders'), month);
  const b = s.budget.monthly;
  document.getElementById('mname').textContent = month.name;
  document.getElementById('mlabel').textContent = month.label;
  document.getElementById('mspent').textContent = rules.money(spent);
  document.getElementById('mof').textContent = b > 0 ? `of ${rules.money(b)}` : 'counted so far';
  document.getElementById('mbarwrap').hidden = !(b > 0);
  if (b > 0) {
    document.getElementById('mbar').style.width = `${Math.min(100, (spent / b) * 100)}%`;
    document.getElementById('mbarwrap').classList.toggle('full', spent > b);
  }
  document.getElementById('mleft').textContent = b > 0
    ? `${spent <= b ? `${rules.money(Math.round((b - spent) * 100) / 100)} left` : `${rules.money(Math.round((spent - b) * 100) / 100)} over`} · ${ledger.resets(month)}`
    : 'No budget set yet.';
  const link = document.getElementById('report');
  link.textContent = b > 0 ? 'Spending report' : 'Set a budget';
  link.href = b > 0 ? '../pages/report.html' : '../pages/report.html#budget';
}

async function render() {
  const list = ticket.sortTickets(await store.parked());
  const waiting = list.filter((p) => p.status === 'waiting' || p.status === 'ready');
  document.getElementById('count').textContent = waiting.length ? `${waiting.length} waiting` : '';
  document.getElementById('list').innerHTML = list.slice(0, 3).map((p) => ticket.ticket(p)).join('');
  document.getElementById('empty').hidden = list.length > 0;
  const s = await store.settings();
  renderMeter(s);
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
