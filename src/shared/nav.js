// The navigation on every extension page, from one place: a bar across the top with the five tabs,
// which on a narrow window sits at the bottom, like the iPhone app's tab bar. The Waiting tab shows
// how many baskets are waiting, in mint once one is ready. Each page has
// <nav class="topbar" data-page="…"></nav> followed by this script, so the bar is there at once.
(function () {
  const nav = document.querySelector('nav.topbar');
  if (!nav) return;
  const ICON = {
    home: '<path d="M3.5 11 12 4l8.5 7"/><path d="M5.5 9.5V20h13V9.5"/><path d="M10 20v-5.5h4V20"/>',
    waiting: '<path d="M7 3.5h10M7 20.5h10"/><path d="M8 3.5v2.8c0 2 4 3.6 4 5.7 0-2.1 4-3.7 4-5.7V3.5M8 20.5v-2.8c0-2 4-3.6 4-5.7 0 2.1 4 3.7 4 5.7v2.8"/>',
    spending: '<path d="M4 20.5h16"/><rect x="5.5" y="11" width="3" height="7" rx="1"/><rect x="10.5" y="6" width="3" height="12" rx="1"/><rect x="15.5" y="13.5" width="3" height="4.5" rx="1"/>',
    note: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
    plan: '<path d="m12 3.8 2.5 5.1 5.6.8-4 3.9 1 5.6-5.1-2.6-5 2.6 1-5.6-4.1-3.9 5.6-.8z"/>',
  };
  const TABS = [
    ['home', 'welcome.html', 'Home'],
    ['waiting', 'waiting.html', 'Waiting'],
    ['spending', 'report.html', 'Spending'],
    ['note', 'note.html', 'Your note'],
    ['plan', 'plan.html', 'Plan'],
  ];
  const here = nav.dataset.page;
  nav.setAttribute('aria-label', 'Till Morning');
  nav.innerHTML = `<div class="topbar-in">
    <a class="brand" href="welcome.html"><img class="dot" src="../../icons/icon-48.png" alt=""> Till Morning</a>
    <div class="navtabs">${TABS.map(([key, href, label]) => `<a href="${href}" data-tab="${key}"${key === here ? ' aria-current="page"' : ''}>
      <span class="ic"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[key]}</svg></span><span class="tx">${label}</span>${key === 'waiting' ? '<b class="badge" id="navcount" aria-hidden="true" hidden></b>' : ''}</a>`).join('')}</div>
  </div>`;

  // The count on the Waiting tab.
  const badge = nav.querySelector('#navcount');
  const waitingTab = nav.querySelector('[data-tab="waiting"]');
  async function count() {
    try {
      const { parked = [] } = await chrome.storage.local.get('parked');
      const open = parked.filter((p) => p.status === 'waiting' || p.status === 'ready');
      const ready = open.filter((p) => p.status === 'ready' || p.readyAt <= Date.now()).length;
      badge.hidden = !open.length;
      badge.textContent = String(open.length);
      badge.classList.toggle('ready', ready > 0);
      waitingTab.setAttribute('aria-label', open.length ? `Waiting, ${open.length} ${open.length === 1 ? 'basket' : 'baskets'}${ready ? `, ${ready} ready` : ''}` : 'Waiting');
    } catch (e) { /* no storage: no count */ }
  }
  if (globalThis.chrome && chrome.storage) {
    count();
    chrome.storage.onChanged.addListener((changes) => { if (changes.parked) count(); });
    setInterval(count, 60000);
  }
})();
