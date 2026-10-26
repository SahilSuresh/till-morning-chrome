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

test('the panel says plainly what the check found, and never "safe"', () => {
  assert.match(text(checks.panel('busy')), /Shop check Checking this shop… Six things, on this computer Address .* Payment/);
  assert.match(text(checks.panel('none', { signals: [], registered: '1998-03-01T00:00:00Z' })),
    /Shop check Passed all 6 checks No scam signs found 6\/6 .* Checks look for warning signs\. They can’t promise a shop is honest\. Site age: \d+ years\./);
  // The registry didn't answer: the site's age wasn't checked, so it passed 5 of 5.
  assert.match(text(checks.panel('none', { signals: [], lookupFailed: true })), /Passed all 5 checks No scam signs found 5\/5 .* age wasn.*t checked/);
  assert.match(text(checks.panel('look', { signals: [{ id: 'young_site' }], reasons: ['Website registered 8 months ago'] })),
    /1 warning sign Worth a closer look before you pay 5\/6 .* Website registered 8 months ago Nothing else found\. .* How to check it yourself/);
  assert.match(text(checks.panel('high', { signals: ['lookalike', 'new_site', 'free_email'], count: 3 })), /High risk 3 warning signs 3\/6/);
  assert.match(text(checks.panel('known', { domain: 'amazon.co.uk' })), /Official site The real amazon\.co\.uk This is the real amazon\.co\.uk, one of the 30 big UK shops/);
  const all = ['busy', 'none', 'look', 'high', 'known', 'trusted', 'unreadable'].map((k) => checks.panel(k, { domain: 'x.com', signals: [], reasons: [] })).join(' ');
  assert.doesNotMatch(all + checks.css(), /\bsafe\b/i);
});

test('the corner sign says the same thing, short', () => {
  assert.equal(checks.verdict('known', { domain: 'asos.com' }).sign, 'Official site');
  assert.equal(checks.verdict('none', { signals: [] }).sign, 'Passed all 6 checks');
  assert.equal(checks.verdict('look', { signals: ['young_site', 'free_email'], reasons: ['a', 'b'] }).sign, '2 warning signs');
  assert.equal(checks.verdict('high', { signals: ['lookalike'], count: 9 }).sign, 'High risk');
});

test('names from a shop are escaped', () => {
  assert.doesNotMatch(checks.panel('known', { domain: '<img src=x onerror=alert(1)>' }), /<img/);
  assert.doesNotMatch(checks.panel('look', { signals: [], reasons: ['<b>bold</b>'] }), /<b>bold/);
});
