// The terms page: the support address from config, when there is one.
const email = globalThis.TM && globalThis.TM.config && globalThis.TM.config.supportEmail;
if (email) {
  const p = document.getElementById('contact');
  p.textContent = 'Email ';
  const a = document.createElement('a');
  a.href = `mailto:${email}`;
  a.textContent = email;
  p.append(a, '.');
}
