// Loads the extension's classic scripts into a fresh context, the way Chrome does: they all share
// one global and hang their parts off globalThis.TM.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function load(files, globals = {}) {
  const context = vm.createContext({ console, URL, setTimeout, clearTimeout, Date, Intl, ...globals });
  context.globalThis = context;
  context.self = context;
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), context, { filename: f });
  return context;
}

module.exports = { load, ROOT };
