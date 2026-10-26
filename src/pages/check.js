// "Show me how to check": the shop's name filled into the links, and what the check noticed.
const q = new URLSearchParams(location.search);
const domain = (q.get('d') || '').toLowerCase().replace(/[^a-z0-9.-]/g, '');
const reasons = q.getAll('r');
if (domain) {
  document.getElementById('shop').textContent = domain;
  document.title = `Check ${domain} yourself · Till Morning`;
}
const name = domain.split('.')[0].replace(/-/g, ' ');
document.getElementById('ch').href = `https://find-and-update.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(name)}`;
document.getElementById('tp').href = domain ? `https://uk.trustpilot.com/review/${encodeURIComponent(domain)}` : 'https://uk.trustpilot.com/';
if (reasons.length) {
  document.getElementById('foundbox').hidden = false;
  const list = document.getElementById('found');
  for (const r of reasons) {
    const li = document.createElement('li');
    li.textContent = r;
    list.appendChild(li);
  }
}
