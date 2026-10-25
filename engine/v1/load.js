// Node-only loader for the bundled lists. The extension will import the same JSON at build time.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const json = (f) => JSON.parse(readFileSync(join(here, 'data', f), 'utf8'));

// Tranco top list: data/tranco.csv ("rank,domain" per line). Download with `npm run lists`.
function loadTopSites(limit = 100000) {
  const file = join(here, 'data', 'tranco.csv');
  const map = new Map();
  if (!existsSync(file)) return map;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const [rank, domain] = line.trim().split(',');
    if (!domain) continue;
    const r = parseInt(rank, 10);
    if (r > limit) break;
    map.set(domain.toLowerCase(), r);
  }
  return map;
}

export function loadContext(options = {}) {
  return {
    brands: json('brands.json'),
    prices: json('prices.json').items,
    knownRetailers: json('known-retailers.json').domains,
    templates: json('templates.json').items,
    topSites: loadTopSites(options.topLimit),
    ...options,
  };
}
