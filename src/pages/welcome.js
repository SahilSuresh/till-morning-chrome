// The welcome page, opened once when Till Morning is installed.
const { store, ledger, plan, rules } = globalThis.TM;
const $ = (id) => document.getElementById(id);
const ALL_SITES = { origins: ['*://*/*'] };

$('monthly').textContent = rules.pounds(plan.PRICES.monthly);
$('yearly').textContent = rules.pounds(plan.PRICES.yearly);

// ---- Check every shop's checkout ---------------------------------------------------------------
function showAllSites(on, asked) {
  $('allow').hidden = on;
  $('allstatus').className = `status${on ? ' ok' : ''}`;
  $('allstatus').textContent = on
    ? "✓ On. Till Morning will check shops it doesn't know. You can turn this off in the toolbar pop-up."
    : asked
      ? 'No problem. The card still works on the 30 big shops, and "Is this legit?" works on any page you press it on.'
      : '';
}
chrome.permissions.contains(ALL_SITES).then((on) => showAllSites(on, false));
$('allow').addEventListener('click', async () => {
  const on = await chrome.permissions.request(ALL_SITES);
  await chrome.runtime.sendMessage({ type: 'allSites' });
  showAllSites(on, true);
});

// ---- Pay, budget, night lock ----------------------------------------------------------------------
async function fill() {
  const s = await store.settings();
  const f = $('setup');
  f.wage.value = s.wage;
  f.monthly.value = s.budget.monthly ?? '';
  f.perOrder.value = s.budget.perOrder ?? '';
  f.payday.value = s.budget.payday;
  $('night').checked = s.nightLock.on;
  $('nfrom').value = String(s.nightLock.from);
  $('nto').value = String(s.nightLock.to);
}
// Your night's hours: when it starts (20:00 to 01:00) and when it ends (05:00 to 10:00).
const hourOptions = (hours) => hours.map((h) => `<option value="${h}">${rules.hh(h)}</option>`).join('');
$('nfrom').innerHTML = hourOptions([20, 21, 22, 23, 0, 1]);
$('nto').innerHTML = hourOptions([5, 6, 7, 8, 9, 10]);
for (const id of ['nfrom', 'nto']) {
  $(id).addEventListener('change', async () => {
    const s = await store.settings();
    await store.saveSettings({ nightLock: { ...s.nightLock, from: Number($('nfrom').value), to: Number($('nto').value) } });
    $('saved').textContent = `Saved. Your night is ${rules.hh(Number($('nfrom').value))} to ${rules.hh(Number($('nto').value))}.`;
  });
}
const num = (v) => (Number(v) > 0 ? Math.round(Number(v) * 100) / 100 : null);
$('setup').addEventListener('change', async (e) => {
  const f = e.currentTarget;
  const wage = num(f.wage.value);
  await store.saveSettings({
    ...(wage ? { wage } : {}),
    budget: { monthly: num(f.monthly.value), perOrder: num(f.perOrder.value), payday: ledger.clampPayday(f.payday.value) },
  });
  $('saved').textContent = 'Saved.';
});
$('night').addEventListener('change', async (e) => {
  const s = await store.settings();
  await store.saveSettings({ nightLock: { ...s.nightLock, on: e.target.checked } });
  $('saved').textContent = 'Saved.';
});
fill();

// ---- A note from calm you ---------------------------------------------------------------------------
chrome.storage.local.get('note').then(({ note }) => {
  if (!note || !note.data) return;
  $('notewhat').textContent = note.text ? `Your note is on the checkout card, in your own voice: “${note.text}”` : `Your note is on the checkout card: ${note.secs} seconds, in your own voice.`;
  $('notego').textContent = 'Change your note';
});
