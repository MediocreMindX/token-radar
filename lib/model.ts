// Token Radar model radar-2: one snapshot in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a
// ceiling) plus 280 pre-token protocols below the floor, by TVL. A protocol is
// pre-token when its record carries no token (no market cap, no CoinGecko id,
// no symbol); live-token protocols are kept apart and shown at market value.
//
// Implied value follows only from the snapshot's own figures, in five steps:
//
//   sector  = median FDV/TVL of live-token protocols in the same category
//             (at least 3 live peers, else the global median 0.205), clamped
//             to [0.05, 1.2] so one outlier peer cannot set the price
//   damp    = min(1.25, (1e9 / max(tvl, 1e8)) ^ 0.12)  — small protocols get a
//             modest boost, giants are damped: value grows slower than TVL
//   growth  = 1 + clamp(change_7d, -40, 80) / 100 * 0.8
//   mature  = 0.7 + 0.3 * min(age_days, 1095) / 1095   (age unknown: 365 days)
//   breadth = 1 + 0.03 * min(chains - 1, 4)            — multi-chain reach
//   implied = round(tvl * sector * damp * growth * mature * breadth)
//
// Every row also carries a risk score (0-100, higher is riskier) built from
// the same figures — single-chain concentration, falling TVL, young age,
// small size and richly priced sector peers — with one plain sentence per
// contributing factor, and the three live sector peers the sector multiple
// was compared against. No protocol name is ever special-cased: the same
// function scores every row.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  size_ref_usd: number;
  size_exponent: number;
  size_cap: number;
  breadth_per_chain: number;
  breadth_max_extra: number;
  sector_min_peers: number;
  sector_floor: number;
  sector_cap: number;
}

export const MODEL: ModelConstants = {
  growth_weight: 0.8,
  growth_floor: -40,
  growth_cap: 80,
  maturity_floor: 0.7,
  maturity_range: 0.3,
  maturity_days: 1095,
  unknown_age_days: 365,
  size_ref_usd: 1_000_000_000,
  size_exponent: 0.12,
  size_cap: 1.25,
  breadth_per_chain: 0.03,
  breadth_max_extra: 4,
  sector_min_peers: 3,
  sector_floor: 0.05,
  sector_cap: 1.2,
};

export const MODEL_VERSION = 'radar-2';
export const EARLY_ROWS = 280;
export const LIVE_ROWS = 24;

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One live-token peer in the row's sector, with its own FDV/TVL. */
export interface PeerInfo {
  slug: string;
  name: string;
  multiple: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  risk_score: number;
  risk_notes: string[];
  sector_peers: PeerInfo[];
  model: {
    sector_multiple: number;
    size_damp: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  risk_score: number;
  risk_notes: string[];
  sector_peers: PeerInfo[];
  sector_multiple: number;
  size_damp: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  global_sector_multiple: number;
  sector_medians: Record<string, number>;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Sector comparables: for each category, the median mcap/TVL of live-token
 * protocols in it — but only with >= sector_min_peers peers, else the global
 * median. Returns the per-category map and the global median.
 */
export function sectorMedians(snapshot: Snapshot, model: ModelConstants): { byCategory: Record<string, number>; global: number } {
  const live = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.tvl_usd > 0);
  const global = median(live.map((p) => p.mcap_usd! / p.tvl_usd).sort((a, b) => a - b)) ?? 0.2;
  const byCat = new Map<string, number[]>();
  for (const p of live) {
    const key = p.category ?? 'Other';
    const arr = byCat.get(key) ?? [];
    arr.push(p.mcap_usd! / p.tvl_usd);
    byCat.set(key, arr);
  }
  const byCategory: Record<string, number> = {};
  for (const [key, vals] of byCat) {
    if (vals.length < model.sector_min_peers) continue;
    const m = median(vals.sort((a, b) => a - b));
    if (m !== null) byCategory[key] = Math.min(model.sector_cap, Math.max(model.sector_floor, m));
  }
  return { byCategory, global: Math.min(model.sector_cap, Math.max(model.sector_floor, global)) };
}

/**
 * The three live-token peers a row is priced against: same category, largest
 * market cap first, each with its own FDV/TVL multiple. Empty when the
 * sector has no live token at all.
 */
export function sectorPeers(snapshot: Snapshot, protocol: SnapshotProtocol): PeerInfo[] {
  return snapshot.protocols
    .filter((p) => p.slug !== protocol.slug && p.category === protocol.category && p.mcap_usd !== null && p.tvl_usd > 0 && p.mcap_usd / p.tvl_usd >= 0.0001)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 3)
    .map((p) => ({ slug: p.slug, name: p.name, multiple: round4(p.mcap_usd! / p.tvl_usd) }));
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

export interface Scored {
  implied: number;
  sectorMultiple: number;
  sizeDamp: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  breadthMult: number;
  age: number | null;
}

/** The five factors and the implied value one protocol gets under `model`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  sector: { byCategory: Record<string, number>; global: number },
): Scored {
  const age = ageDays(asOf, protocol.listed_at);
  const sectorMultiple = sector.byCategory[protocol.category ?? 'Other'] ?? sector.global;
  const sizeDamp = Math.min(model.size_cap, Math.pow(model.size_ref_usd / Math.max(protocol.tvl_usd, 100_000_000), model.size_exponent));
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const breadthMult = 1 + model.breadth_per_chain * Math.min(Math.max(protocol.chains.length - 1, 0), model.breadth_max_extra);
  const implied = Math.max(1, Math.round(protocol.tvl_usd * sectorMultiple * sizeDamp * growthMult * maturityMult * breadthMult));
  return { implied, sectorMultiple, sizeDamp, growthPct, growthMult, maturityMult, breadthMult, age };
}

/**
 * Risk, 0-100 (higher is riskier), from the same figures the value uses.
 * Each contributing factor adds points and one plain sentence; a row with
 * no factor at all scores 0 and says so. The points are fixed weights, not
 * tuned per protocol: concentration 25/10, falling TVL 20/10, young age
 * 15/5, small size 15/5, richly priced peers 10, unknown growth 10.
 */
export function riskFor(p: SnapshotProtocol, age: number | null, sectorMultiple: number): { score: number; notes: string[] } {
  let score = 0;
  const notes: string[] = [];
  if (p.chains.length <= 1) {
    score += 25;
    notes.push(`Single-chain: all of its TVL sits on ${(p.chains[0] ?? 'one chain')}, so one chain outage or bridge halt strands the position.`);
  } else if (p.chains.length === 2) {
    score += 10;
    notes.push(`Only two chains carry its TVL, so the position is concentrated on ${p.chains.join(' and ')}.`);
  }
  if (p.change_7d === null) {
    score += 10;
    notes.push(`No seven-day TVL change is reported, so recent momentum cannot be checked.`);
  } else if (p.change_7d < -20) {
    score += 20;
    notes.push(`TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in seven days, so the position may be shrinking before any launch.`);
  } else if (p.change_7d < 0) {
    score += 10;
    notes.push(`TVL slipped ${Math.abs(p.change_7d).toFixed(1)}% in seven days.`);
  }
  if (age === null) {
    score += 10;
    notes.push(`No listing date is recorded, so how long it has run with no token is unknown.`);
  } else if (age < 180) {
    score += 15;
    notes.push(`Listed less than six months ago, so its record is short and its points program may still change.`);
  } else if (age < 365) {
    score += 5;
    notes.push(`Listed less than a year ago.`);
  }
  if (p.tvl_usd < 100_000_000) {
    score += 15;
    notes.push(`Small TVL under $100M: a few large withdrawals move its totals fast.`);
  } else if (p.tvl_usd < 250_000_000) {
    score += 5;
    notes.push(`TVL under $250M, smaller than most of the watchlist.`);
  }
  if (sectorMultiple >= 1.0) {
    score += 10;
    notes.push(`Its sector peers trade rich at ${sectorMultiple.toFixed(2)}x TVL, so the implied value leans on a high multiple.`);
  }
  if (notes.length === 0) notes.push(`No single risk factor stands out: multi-chain, growing or flat TVL, and a sector multiple under 1x.`);
  return { score: Math.min(100, score), notes };
}

function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const sector = sectorMedians(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const s = impliedValue(p, snapshot.as_of, model, sector);
    const risk = riskFor(p, s.age, s.sectorMultiple);
    const peers = sectorPeers(snapshot, p);
    return { p, s, risk, peers };
  });
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((x, i) => ({
    rank: i + 1,
    slug: x.p.slug,
    name: x.p.name,
    category: x.p.category,
    chains: x.p.chains,
    tvl_usd: x.p.tvl_usd,
    change_7d: x.p.change_7d,
    mcap_usd: x.p.mcap_usd,
    listed_at: x.p.listed_at,
    gecko_id: x.p.gecko_id,
    symbol: x.p.symbol,
    token_status: 'pre-token',
    age_days: x.s.age,
    implied_value_usd: x.s.implied,
    risk_score: x.risk.score,
    risk_notes: x.risk.notes,
    sector_peers: x.peers,
    model: {
      sector_multiple: round4(x.s.sectorMultiple),
      size_damp: round4(x.s.sizeDamp),
      growth_pct: x.s.growthPct,
      growth_multiplier: round4(x.s.growthMult),
      maturity_multiplier: round4(x.s.maturityMult),
      breadth_multiplier: round4(x.s.breadthMult),
      age_days: x.s.age,
    },
    farm_steps: farmSteps(x.p, x.s.age).map(stepText),
  }));
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A protocol's farm plan: eight steps, each an action with a cost and a time. */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  const l1 = chain === 'Ethereum';
  return [
    { text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`, cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: action, cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`, time: '15 minutes to set up' },
    { text: `Fund the wallet with $${capital} of USDC on ${chain} before you start, so the deposit and the gas come from one place.`, cost: l1 ? 'about $8 to $15 of gas on Ethereum mainnet' : 'about $1 to $3 of gas on this chain', time: '10 minutes' },
    { text: `Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `Set a reminder to check the position weekly: if its TVL falls more than 20% in a week or the points program ends, unwind it.`, cost: 'nothing but the check', time: '5 minutes a week' },
    { text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`, cost: 'nothing but the log', time: '5 minutes' },
  ];
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank, slug: row.slug, name: row.name, category: row.category, chains: row.chains,
    tvl_usd: row.tvl_usd, change_7d: row.change_7d, mcap_usd: row.mcap_usd, listed_at: row.listed_at,
    age_days: row.age_days, implied_value_usd: row.implied_value_usd,
    risk_score: row.risk_score, risk_notes: row.risk_notes, sector_peers: row.sector_peers,
    sector_multiple: row.model.sector_multiple, size_damp: row.model.size_damp,
    growth_multiplier: row.model.growth_multiplier, maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
  };
}

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const sector = sectorMedians(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model, model_version: MODEL_VERSION, watchlist_size: snapshot.watchlist.length,
    board_size: board.length, early_size: early, live_size: live.length,
    global_sector_multiple: sector.global, sector_medians: sector.byCategory,
    rows: board.map(radarRow), live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new SnapshotError('snapshot.json is not JSON'); }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug, name: p.name, category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
