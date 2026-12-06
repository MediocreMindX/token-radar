// Self-check for the built board: run after `node main.ts` writes out/.
import { readFileSync } from 'node:fs';
const snap = JSON.parse(readFileSync(process.argv[2] ?? '/home/hatch/workspace/makefun/token-radar-01/token-radar-01-kit/input/snapshot.json', 'utf8'));
const board = JSON.parse(readFileSync(process.argv[3] ?? 'out/board.json', 'utf8'));
const rows = board.rows;
let fail = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS' : 'FAIL') + ' ' + msg); if (!ok) fail++; };
check(rows.length >= 100, `rows=${rows.length} >= 100`);
const missing = snap.watchlist.filter((s) => !rows.some((r) => r.slug === s));
check(missing.length === 0, `watchlist coverage 40/40 (missing: ${missing.join(',') || 'none'})`);
check(rows.every((r, i) => r.rank === i + 1), 'ranks are exactly 1..N in order');
check(rows.every((r, i) => i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd), 'implied value non-increasing by rank');
check(new Set(rows.map((r) => r.implied_value_usd)).size > 1, 'implied values are not all equal');
check(rows.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every((x) => x.length >= 20 && x.length <= 600)), 'farm steps 3-12, each 20-600 chars');
check(rows.every((r) => r.model.sector_multiple >= 0.05 && r.model.sector_multiple <= 1.2), 'sector multiple in [0.05, 1.2]');
console.log('top5:', rows.slice(0, 5).map((r) => `#${r.rank} ${r.name} $${r.implied_value_usd}`).join(' | '));
process.exit(fail ? 1 : 0);
