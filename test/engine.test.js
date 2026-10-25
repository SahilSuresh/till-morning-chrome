// The scam check in the extension is the engine that passed round 2, unchanged.
//  1. The frozen engine files and lists match the hashes taken when engine v1 was frozen.
//  2. src/engine/scamcheck.js is exactly what the build script makes from the frozen file.
//  3. With the round-2 test snapshots (TM_SNAPSHOTS=<dir of *.json>), every shop gets the same
//     level, level without the lookup, and signals as in the round-2 results.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { load, ROOT } = require('./load');

const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { TM } = load(['src/engine/scamcheck.js', 'src/engine/context.js']);
const ctx = TM.scamContext.contextFrom({
  brands: JSON.parse(read('src/engine/data/brands.json')),
  prices: JSON.parse(read('src/engine/data/prices.json')),
  knownRetailers: JSON.parse(read('src/engine/data/known-retailers.json')),
  templates: JSON.parse(read('src/engine/data/templates.json')),
  tranco: read('src/engine/data/tranco.csv'),
});

test('the frozen engine v1 files are unchanged', async () => {
  const build = await import(path.join(ROOT, 'scripts/build-engine.mjs'));
  assert.deepEqual(build.verify(), []);
  assert.equal(read('engine/v1/FROZEN_AT').trim(), '2026-10-25T03:22:11Z');
});

test('the shipped engine is the frozen engine, only wrapped', async () => {
  const build = await import(path.join(ROOT, 'scripts/build-engine.mjs'));
  const src = read('engine/v1/scamcheck.js');
  const hash = crypto.createHash('sha256').update(src).digest('hex');
  assert.equal(read('src/engine/scamcheck.js'), build.wrap(src, hash));
  assert.deepEqual(Object.keys(TM.scam).sort(), ['LEVELS', 'amounts', 'analyze', 'discounts', 'registrableDomain']);
});

test('the lists load the way the test loaded them', () => {
  assert.equal(ctx.topSites.size, 100000);
  assert.ok(ctx.brands.length > 10);
  assert.ok(ctx.knownRetailers.includes('asos.com'));
});

const SNAPS = process.env.TM_SNAPSHOTS;
const expected = read('test/fixtures/round2/expected.csv').trim().split(/\r?\n/).slice(1).map((l) => {
  const [domain, label, reachable, level, levelNoLookup, signals] = l.split(',');
  return { domain, label, reachable: reachable === 'true', level, levelNoLookup, signals };
});

test('same verdict as round 2 on all 300 test shops', { skip: !SNAPS && 'set TM_SNAPSHOTS to the unpacked round-2 snapshots' }, () => {
  const diffs = [];
  let n = 0;
  for (const row of expected) {
    if (!row.reachable) continue;
    const snap = JSON.parse(fs.readFileSync(path.join(SNAPS, `${row.domain}.json`), 'utf8'));
    const r = TM.scam.analyze(snap, ctx);
    const r0 = TM.scam.analyze(snap, { ...ctx, noLookup: true });
    const signals = r.signals.map((x) => x.id).join(' ');
    if (r.level !== row.level || r0.level !== row.levelNoLookup || signals !== row.signals) diffs.push(`${row.domain}: ${r.level}/${r0.level} [${signals}] vs ${row.level}/${row.levelNoLookup} [${row.signals}]`);
    n += 1;
  }
  assert.equal(n, 296);
  assert.deepEqual(diffs, []);
});

// The concept skips the registry lookup for the top 100,000 sites. Does that change any verdict?
test('skipping the lookup for top sites changes no round-2 verdict', { skip: !SNAPS && 'needs TM_SNAPSHOTS' }, () => {
  const changed = [];
  for (const row of expected) {
    if (!row.reachable) continue;
    const snap = JSON.parse(fs.readFileSync(path.join(SNAPS, `${row.domain}.json`), 'utf8'));
    const domain = TM.scam.registrableDomain(snap.host);
    if (!ctx.topSites.get(domain)) continue;
    const r = TM.scam.analyze({ ...snap, rdap: null }, ctx);
    if (r.level !== row.level) changed.push(`${row.domain} (${row.label}): ${row.level} -> ${r.level}`);
  }
  assert.deepEqual(changed, []);
});
