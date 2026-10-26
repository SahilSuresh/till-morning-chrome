// The spending report: week or month, built from the log on this computer. It counts what was
// spent, never what was "saved", and an over-budget buy is just a line, never a red mark.
const { store, ledger, rules } = globalThis.TM;
const { money, pounds } = rules;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const day = ledger.dayLabel;

let range = 'month';
try { range = localStorage.getItem('tm_range') || 'month'; } catch (e) { /* ignore */ }

async function render() {
  const s = await store.settings();
  const [orders, parked, moments] = await Promise.all([store.list('orders'), store.parked(), store.list('moments')]);
  const period = range === 'week' ? ledger.week(new Date()) : ledger.month(new Date(), s.budget.payday);
  const r = ledger.report({ orders, parked, moments, budget: s.budget }, period);

  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.range === range));
  $('title').textContent = range === 'week' ? 'This week' : `${period.name} spending`;
  $('total').textContent = pounds(r.total);
  $('of').textContent = r.budget ? `of ${money(r.budget)} · ${period.label}` : period.label;
  $('barwrap').hidden = !r.budget;
  if (r.budget) {
    $('bar').style.width = `${Math.min(100, (r.total / r.budget) * 100)}%`;
    $('barwrap').classList.toggle('full', r.total > r.budget);
  }
  $('left').textContent = r.budget ? (r.left >= 0 ? `${money(r.left)} left · ${ledger.resets(period)}` : `${money(-r.left)} over · ${ledger.resets(period)}`) : '';
  $('later').textContent = r.stillToPay.amount > 0 ? `Still to pay later ${pounds(r.stillToPay.amount)}` : '';

  $('types').innerHTML = r.byType.length
    ? r.byType.map((t) => `<div class="line type" data-type="${esc(t.type)}" style="--share:${r.total > 0 ? Math.round((t.amount / r.total) * 100) : 0}%"><span>${esc(t.type)}</span><b>${pounds(t.amount)}</b></div>`).join('')
    : '<div class="line muted"><span>Nothing counted yet.</span></div>';

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  $('facts').innerHTML = [
    ['Still to pay later', r.stillToPay.plans ? `${pounds(r.stillToPay.amount)} · ${plural(r.stillToPay.plans, 'plan')}` : 'Nothing'],
    ['Over budget at checkout', r.overBudget.times ? `${plural(r.overBudget.times, 'time')} · parked ${r.overBudget.parked}, went ahead ${r.overBudget.wentAhead}${r.overBudget.tookOneOut ? `, took one out ${r.overBudget.tookOneOut}` : ''}` : 'Not yet'],
    ['Baskets slept on', r.sleptOn.baskets ? `${r.sleptOn.baskets} · let go ${r.sleptOn.letGo}` : 'None yet'],
    ['Sent back', r.sentBack.orders ? `${plural(r.sentBack.orders, 'order')} · ${pounds(r.sentBack.amount)}` : 'Nothing'],
    ...(r.noBuy.saved || r.noBuy.essential ? [['No-buy month', `${plural(r.noBuy.saved, 'basket')} saved for later · ${r.noBuy.essential} essential`]] : []),
  ].map(([k, v]) => `<div class="line"><span>${k}</span><span class="muted">${esc(v)}</span></div>`).join('');

  $('range').textContent = period.label;
  $('noorders').hidden = r.orders.length > 0;
  $('orders').innerHTML = r.orders.map((o) => {
    const back = o.status === 'returned';
    const how = [day(o.at), o.payLater, o.source === 'manual' ? 'added by you' : ''].filter(Boolean).join(' · ');
    const acts = back
      ? `<span class="tag">Back on your limit</span><button data-act="counted" data-id="${esc(o.id)}">Undo</button>`
      : `<button data-act="returned" data-id="${esc(o.id)}">Sent it back</button><button data-act="not-order" data-id="${esc(o.id)}">Not an order</button>`;
    return `<div class="order${back ? ' back' : ''}">
      <span class="who">${esc(o.host)}</span><span class="amt">${pounds(o.total)}</span>
      <span class="meta">${esc(back ? `Sent back on ${day(o.returnedAt)}` : how)}</span><span class="acts">${acts}</span></div>`;
  }).join('');

  renderNoBuy(s);

  const f = $('budgetform');
  if (document.activeElement?.form !== f) {
    f.monthly.value = s.budget.monthly ?? '';
    f.perOrder.value = s.budget.perOrder ?? '';
    f.payday.value = s.budget.payday;
  }
}

document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-range]');
  if (!b) return;
  range = b.dataset.range;
  try { localStorage.setItem('tm_range', range); } catch (err) { /* ignore */ }
  render();
});

$('orders').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  await chrome.runtime.sendMessage({ type: 'fixOrder', id: b.dataset.id, status: b.dataset.act });
  render();
});

$('addform').date.value = new Date().toISOString().slice(0, 10);
$('addform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const [y, m, d] = f.date.value.split('-').map(Number);
  const now = new Date();
  const at = new Date(y, m - 1, d, now.getHours(), now.getMinutes()).getTime();
  const r = await chrome.runtime.sendMessage({ type: 'addOrder', host: f.host.value, total: f.total.value, at, payLater: f.payLater.value });
  if (r && r.ok) {
    f.host.value = '';
    f.total.value = '';
    $('add').open = false;
    render();
  }
});

// Budget saves as you type. Empty means no budget.
$('budgetform').addEventListener('change', async (e) => {
  const f = e.currentTarget;
  const num = (v) => (Number(v) > 0 ? Math.round(Number(v) * 100) / 100 : null);
  await store.saveSettings({ budget: { monthly: num(f.monthly.value), perOrder: num(f.perOrder.value), payday: ledger.clampPayday(f.payday.value) } });
  $('saved').textContent = 'Saved.';
  render();
});

// ---- No-buy month -----------------------------------------------------------------------------------
const TYPE_LABEL = (t) => (t === 'Other' ? 'Other shops' : t);
const DEFAULT_PAUSED = ['Fashion', 'Beauty and chemist', 'Home and tech', 'Marketplace', 'Takeaway'];
$('nbtypes').insertAdjacentHTML('beforeend', ledger.NOBUY_TYPES.map((t) =>
  `<label><input type="checkbox" name="types" value="${esc(t)}"${DEFAULT_PAUSED.includes(t) ? ' checked' : ''}> ${esc(TYPE_LABEL(t))}</label>`).join(''));
{
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  $('nbnext').textContent = `1 ${ledger.MONTH(first)}: No-buy ${ledger.MONTH(first)}`;
}

function renderNoBuy(s) {
  const st = ledger.noBuy(s.noBuy);
  $('nbon').hidden = !st;
  $('nbform').hidden = !!st;
  if (!st) return;
  const types = st.types.map(TYPE_LABEL).join(', ');
  $('nbname').textContent = st.name === 'No-buy month' ? (st.state === 'on' ? 'On now' : 'Starting soon') : st.name;
  $('nbday').textContent = st.state === 'on' ? `day ${st.day} of ${st.of}` : `starts ${st.starts}`;
  $('nbmore').textContent = `${types} ${st.types.length === 1 ? 'is' : 'are'} paused until ${st.until}. Everything else goes through as usual.`;
}

$('nbform').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const types = [...f.querySelectorAll('input[name="types"]:checked')].map((i) => i.value);
  if (!types.length) { $('nbsaved').textContent = 'Pick at least one kind of shop to pause.'; return; }
  const r = await chrome.runtime.sendMessage({ type: 'noBuy', action: 'start', start: f.start.value, types });
  $('nbsaved').textContent = r && r.ok ? 'Started.' : r && r.reason === 'locked' ? 'No-buy month needs a plan.' : "Couldn't start it.";
  render();
});
$('nbend').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'noBuy', action: 'end' });
  $('nbsaved').textContent = 'Ended.';
  render();
});

chrome.storage.onChanged.addListener(() => render());
render().then(() => { if (['#budget', '#nobuy'].includes(location.hash)) $(location.hash.slice(1)).scrollIntoView(); });
