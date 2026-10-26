// The privacy page. Inside the extension it also offers "Delete everything"; the same page can be
// hosted on the web for the store listing, where that button stays hidden.
const $ = (id) => document.getElementById(id);
const email = globalThis.TM && globalThis.TM.config && globalThis.TM.config.supportEmail;
if (email) {
  $('contact').textContent = 'Email ';
  const a = document.createElement('a');
  a.href = `mailto:${email}`;
  a.textContent = email;
  $('contact').append(a, '.');
}

const inExtension = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;
if (inExtension) {
  $('wipe').hidden = false;
  $('wipe').addEventListener('click', async () => {
    if (!confirm('Delete your counted orders, waiting room, settings and caches? This can\'t be undone.')) return;
    const r = await chrome.runtime.sendMessage({ type: 'deleteData' });
    $('wiped').className = `status${r && r.ok ? ' ok' : ''}`;
    $('wiped').textContent = r && r.ok ? '✓ Deleted.' : "Couldn't delete. Try again.";
  });
}
