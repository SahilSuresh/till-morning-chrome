// Toolbar pop-up: the waiting room at a glance, plus the two settings people change most.
const { store, ticket, ledger, rules, plan } = globalThis.TM;

// The free week, or a nudge when the pause is off. Nothing shows on a paid plan.
async function renderPlan() {
  const p = plan.status(await store.planRecord());
  const line = document.getElementById('planline');
  line.hidden = p.kind === 'paid';
  line.classList.toggle('off', p.kind === 'ended');
  line.innerHTML = p.kind === 'trial'
    ? `<b>Free week, day ${p.day} of ${p.of}.</b> See plans`
    : '<b>The pause is off.</b> The scam check is still on. See plans';
}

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
  const nb = ledger.noBuy(s.noBuy);
  const nbLine = document.getElementById('nobuyline');
  nbLine.hidden = !nb;
  if (nb) {
    const types = nb.types.map((t) => (t === 'Other' ? 'other shops' : t)).join(', ');
    nbLine.textContent = nb.state === 'on' ? `${nb.name}, day ${nb.day} of ${nb.of}: ${types} paused` : `${nb.name} starts ${nb.starts}: ${types}`;
  }
  const link = document.getElementById('report');
  link.textContent = b > 0 ? 'Spending report' : 'Set a budget';
  link.href = b > 0 ? '../pages/report.html' : '../pages/report.html#budget';
}

// Hello, as the app says it, by the time of day.
function greet() {
  const h = new Date().getHours();
  document.getElementById('greet').textContent =
    h < 5 ? 'Up late?' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : h < 23 ? 'Good evening' : 'Up late?';
}

async function render() {
  greet();
  const list = ticket.sortTickets(await store.parked());
  const waiting = list.filter((p) => p.status === 'waiting' || p.status === 'ready');
  document.getElementById('count').textContent = waiting.length ? `${waiting.length} waiting` : '';
  document.getElementById('list').innerHTML = list.slice(0, 3).map((p) => ticket.ticket(p)).join('');
  document.getElementById('empty').hidden = list.length > 0;
  const s = await store.settings();
  renderPlan();
  renderMeter(s);
  document.getElementById('night').checked = s.nightLock.on;
  document.getElementById('nightpill').hidden = !s.nightLock.on;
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
  document.getElementById('nightpill').hidden = !e.target.checked;
});
document.getElementById('wage').addEventListener('change', (e) => {
  const v = parseFloat(e.target.value);
  if (v > 0) store.saveSettings({ wage: v });
});

render();

// ---- Is this legit? ---------------------------------------------------------------------------------
// Reads the tab you're on (Chrome lets the pop-up do that once you click it), gathers the shop's
// pages the same way the checkout card does, and runs the same check.
const $ = (id) => document.getElementById(id);
const escHtml = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function verdictHtml(r) {
  const list = (r.reasons || []).map((x) => `<li>${escHtml(x)}</li>`).join('');
  const how = '<button class="link" id="howto">How to check it yourself</button>';
  const age = r.lookupFailed ? '<p>The registry didn\'t answer, so the site\'s age wasn\'t checked.</p>' : '';
  if (r.level === 'high') {
    const n = r.count || (r.reasons || []).length;
    const more = n > (r.reasons || []).length ? `<p>and ${n - r.reasons.length} more.</p>` : '';
    return `<b class="high">✕ High risk</b><p>${escHtml(r.domain)} shows ${n} risk signal${n === 1 ? '' : 's'}.</p><ul>${list}</ul>${more}<p>Risk signals, not proof.</p>${age}${how}`;
  }
  if (r.level === 'look') {
    return `<b class="look">? Worth a closer look</b><ul>${list}</ul><p>No other risk signals found. That isn't a guarantee.</p>${age}${how}`;
  }
  if (r.level === 'unreadable') return '<b class="look">Couldn\'t read this shop yet</b><p>The page is showing a security check, or hasn\'t loaded. Try again once the shop\'s page is showing.</p>';
  if (r.level === 'trusted') return `<b class="none">You trust ${escHtml(r.domain)}</b><p>You told Till Morning you trust this shop, so it doesn't warn you about it.</p>`;
  return `<b class="none">✓ No risk signals found</b><p>${r.known ? `${escHtml(r.domain)} is a well-known shop. ` : ''}That isn't a guarantee.</p>${age}`;
}

$('legit').addEventListener('click', async () => {
  const v = $('verdict');
  const button = $('legit');
  v.hidden = false;
  v.innerHTML = 'Reading this shop’s pages…';
  button.disabled = true;
  try {
    // ?tab=<id> picks the tab when this page is opened outside the toolbar (the browser tests do this).
    const asked = Number(new URLSearchParams(location.search).get('tab'));
    const tab = asked ? await chrome.tabs.get(asked) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab || !/^https?:/i.test(tab.url || '')) {
      v.textContent = 'Open a shop page first, then press Check.';
      return;
    }
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['src/shared/reader.js', 'src/engine/scamcheck.js', 'src/content/snapshot.js'] });
    const [{ result: snapshot }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.TM.snapshot.build() });
    const r = await chrome.runtime.sendMessage({ type: 'scan', snapshot });
    if (!r || !r.ok) throw new Error('no answer');
    v.innerHTML = verdictHtml(r);
    $('howto')?.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'howto', domain: r.domain, reasons: r.all || r.reasons, level: r.level }));
  } catch (e) {
    v.textContent = "Couldn't read this page. Chrome doesn't let extensions read some pages, like the Chrome Web Store.";
  } finally {
    button.disabled = false;
  }
});

// ---- Check every shop's checkout (optional permission) -----------------------------------------------
const ALL_SITES = { origins: ['*://*/*'] };
chrome.permissions.contains(ALL_SITES).then((on) => { $('allsites').checked = on; });
$('allsites').addEventListener('change', async (e) => {
  if (e.target.checked) e.target.checked = await chrome.permissions.request(ALL_SITES);
  else await chrome.permissions.remove(ALL_SITES);
  chrome.runtime.sendMessage({ type: 'allSites' });
});
