const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, ROOT } = require('./load');

const { checks } = load(['src/shared/checks.js']).TM;
const text = (html) => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('every signal the engine can find belongs to one of the six checks', () => {
  const engine = fs.readFileSync(path.join(ROOT, 'src/engine/scamcheck.js'), 'utf8');
  const ids = [...new Set([...engine.matchAll(/id: '([a-z_]+)'/g)].map((m) => m[1]))];
  assert.ok(ids.length > 20);
  const mapped = checks.CHECKS.flatMap((c) => c.ids);
  assert.deepEqual(ids.filter((id) => !mapped.includes(id)), []);
  assert.equal(new Set(mapped).size, mapped.length, 'each signal is in one check only');
});

test('the six checks: a tick, a flag, or "not checked" when the registry did not answer', () => {
  const s = checks.summarize({ signals: [{ id: 'new_site' }, { id: 'brand_discount' }, { id: 'timer_reset' }] });
  assert.deepEqual(Array.from(s, (c) => `${c.key}:${c.state}`), ['address:ok', 'age:flag', 'prices:flag', 'pressure:flag', 'owner:ok', 'pay:ok']);
  assert.equal(checks.summarize({ signals: [], lookupFailed: true })[1].state, 'skip');
  assert.equal(checks.summarize({ signals: [{ id: 'something_new' }] })[4].state, 'flag', 'a new signal counts under "Who runs it"');
});

test('site age reads like a person would say it', () => {
  const now = Date.parse('2026-10-26T12:00:00Z');
  assert.equal(checks.age('1998-03-01T00:00:00Z', now), '28 years');
  assert.equal(checks.age('2026-05-01T00:00:00Z', now), '5 months');
  assert.equal(checks.age('2026-10-17T00:00:00Z', now), '9 days');
  assert.equal(checks.age(null, now), '');
});

test('the panel says what the check found, in the agreed words, and never "safe"', () => {
  assert.match(text(checks.panel('busy')), /Shop check Checking this shop… Address .* Payment/);
  assert.match(text(checks.panel('none', { signals: [], registered: '1998-03-01T00:00:00Z' })), /✓ No risk signals found on this shop\. .* That isn't a guarantee\. Site age: \d+ years\./);
  assert.match(text(checks.panel('look', { signals: [{ id: 'young_site' }], reasons: ['Website registered 8 months ago'] })), /\? Worth a closer look .* Website registered 8 months ago .* How to check it yourself/);
  assert.match(text(checks.panel('high', { signals: [{ id: 'lookalike' }] })), /High risk/);
  assert.match(text(checks.panel('known', { domain: 'amazon.co.uk' })), /Known shop ✓ The real amazon\.co\.uk nothing found ✓ On the 30-shop list/);
  const all = ['busy', 'none', 'look', 'high', 'known', 'trusted', 'unreadable'].map((k) => checks.panel(k, { domain: 'x.com', signals: [], reasons: [] })).join(' ');
  assert.doesNotMatch(all + checks.css(), /\bsafe\b/i);
});

test('names from a shop are escaped', () => {
  assert.doesNotMatch(checks.panel('known', { domain: '<img src=x onerror=alert(1)>' }), /<img/);
  assert.doesNotMatch(checks.panel('look', { signals: [], reasons: ['<b>bold</b>'] }), /<b>bold/);
});
