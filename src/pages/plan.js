// The plan page: where the free week stands, the two plans, and manage or cancel.
const { plan, rules, ledger } = globalThis.TM;
const $ = (id) => document.getElementById(id);
const { pounds } = rules;
let period = 'yearly';

$('py').textContent = `${pounds(plan.PRICES.yearly)} a year`;
$('pym').textContent = `about ${pounds(plan.perMonth(plan.PRICES.yearly))} a month`;
$('pm').textContent = `${pounds(plan.PRICES.monthly)} a month`;

const when = (t) => ledger.dayLabel(t);

async function render() {
  const p = await chrome.runtime.sendMessage({ type: 'plan' });
  if (!p || !p.ok) return;
  if (p.kind === 'trial') {
    $('now').textContent = `Free week, day ${p.day} of ${p.of}`;
    $('nowmore').textContent = `It ends ${when(p.endsAt)}. No card was taken, so nothing will be charged. Pick a plan to keep the pause after that.`;
  } else if (p.kind === 'paid') {
    $('now').textContent = `You're on the ${p.period === 'monthly' ? 'monthly' : 'yearly'} plan`;
    $('nowmore').textContent = p.cancelsAt
      ? `Cancelled. The pause stays on until ${when(p.cancelsAt)}.`
      : p.renewsAt ? `It renews ${when(p.renewsAt)} for ${pounds(plan.PRICES[p.period] || plan.PRICES.yearly)}.` : '';
  } else {
    $('now').textContent = p.hadPlan ? 'Your plan has ended' : 'Your free week has ended';
    $('nowmore').textContent = 'The pause, budget and report are off. Your log and settings are kept. The scam check is still on, free.';
  }
  $('pickbox').hidden = p.kind === 'paid';
  $('managebox').hidden = p.kind !== 'paid';
  if (!p.payments) {
    $('buy').disabled = true;
    $('buy').textContent = 'Payments open soon';
    $('buynote').textContent = p.kind === 'trial'
      ? "Plans can't be bought in this version yet. Everything stays on during your free week."
      : "Plans can't be bought in this version yet.";
  }
}

document.querySelector('.plans').addEventListener('click', (e) => {
  const b = e.target.closest('.plan');
  if (!b) return;
  period = b.dataset.period;
  for (const x of document.querySelectorAll('.plan')) x.setAttribute('aria-checked', String(x === b));
  if (!$('buy').disabled) $('buy').textContent = `Continue with ${period}`;
});
$('buy').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'buy', period }));
$('manage').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'manage' }));
chrome.storage.onChanged.addListener((changes) => { if (changes.plan) render(); });
render();
