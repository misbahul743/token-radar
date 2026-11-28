// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds the
// strongest pre-token protocols below the watchlist floor: the early rows the radar exists to find. A
// protocol is pre-token when its index entry records no token (no market cap, no CoinGecko id, no
// symbol); the snapshot's live-token protocols are kept apart and shown at the market's own values,
// never mixed into the ranked board.
//
// Implied value (model radar-2) is derived from the snapshot's own figures, never from a list of names:
//
//   multiple   = the mcap/TVL multiple the market already pays for this protocol's category: the
//                median mcap/TVL of the snapshot's tokenised protocols in the same category, pulled
//                toward the global median by SHRINK_K pseudo-peers and clamped, so a category the
//                market prices richly (or thinly) carries that price into its pre-token rows, and a
//                category with one loud peer cannot shout down the whole market.
//   base       = tvl_usd x multiple
//   growthMult = 1 + clamp(change_7d, -60, 120) / 100 x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   breadth    = 1 + 0.02 x min(chains - 1, 10)           (a wider deployment is harder to fake)
//   implied    = max(1, round(base x growthMult x maturity x breadth))
//
// The same function scores every row: no protocol name is ever special-cased, and the dashboard
// restates the model and recomputes each row from the figures beside it.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  shrink_k: number;
  multiple_floor: number;
  multiple_cap: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_per_chain: number;
  breadth_max_extra: number;
}

export const MODEL: ModelConstants = {
  shrink_k: 4,
  multiple_floor: 0.03,
  multiple_cap: 2,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  breadth_per_chain: 0.02,
  breadth_max_extra: 10,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** How many pre-token protocols below the watchlist floor the early radar carries, by implied value. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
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
  model: {
    category_multiple: number;
    category_peers: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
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
  category_multiple: number;
  category_peers: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One category's market multiple: what the snapshot's tokenised peers trade at, per TVL dollar. */
export interface CategoryMultiple {
  category: string | null;
  multiple: number;
  peers: number;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  global_multiple: number;
  live_peers: number;
  multiples: CategoryMultiple[];
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The market multiples this snapshot carries: one per category, plus the global fallback. */
export interface MarketMultiples {
  global: number;
  peers: number;
  byCategory: Map<string, { multiple: number; peers: number; median: number }>;
}

/**
 * What the market pays for a TVL dollar, read off the snapshot's own tokenised protocols: every
 * protocol that records a market cap gives one mcap/TVL observation. A category's multiple is its
 * peers' median, pulled toward the global median by SHRINK_K pseudo-peers and clamped to
 * [MULTIPLE_FLOOR, MULTIPLE_CAP]; a category with no tokenised peer gets the global median itself.
 */
export function marketMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): MarketMultiples {
  const ratios: number[] = [];
  const perCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    ratios.push(ratio);
    if (p.category !== null) {
      const list = perCategory.get(p.category);
      if (list === undefined) perCategory.set(p.category, [ratio]);
      else list.push(ratio);
    }
  }
  const global = ratios.length > 0 ? median(ratios) : 1;
  const byCategory = new Map<string, { multiple: number; peers: number; median: number }>();
  for (const [category, list] of perCategory) {
    const med = median(list);
    const shrunk = (list.length * med + model.shrink_k * global) / (list.length + model.shrink_k);
    const multiple = round4(Math.min(model.multiple_cap, Math.max(model.multiple_floor, shrunk)));
    byCategory.set(category, { multiple, peers: list.length, median: med });
  }
  return { global: round4(global), peers: ratios.length, byCategory };
}

/** The multiple one protocol is priced at, and how many tokenised peers priced it. */
function multipleFor(market: MarketMultiples, category: string | null): { multiple: number; peers: number } {
  if (category !== null) {
    const entry = market.byCategory.get(category);
    if (entry !== undefined) return { multiple: entry.multiple, peers: entry.peers };
  }
  return { multiple: market.global, peers: market.peers };
}

/** The multipliers and the implied value one protocol gets under `model` and `market`. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  market: MarketMultiples,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; categoryMultiple: number; categoryPeers: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const breadthMult = 1 + model.breadth_per_chain * Math.min(Math.max(protocol.chains.length - 1, 0), model.breadth_max_extra);
  const { multiple, peers } = multipleFor(market, protocol.category);
  const base = protocol.tvl_usd * multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult * breadthMult));
  return { implied, growthPct, growthMult, maturityMult, breadthMult, categoryMultiple: multiple, categoryPeers: peers, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const market = marketMultiples(snapshot, model);
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const score = (p: SnapshotProtocol) => impliedValue(p, snapshot.as_of, model, market);
  // The early radar: pre-token protocols below the watchlist floor, taken by the model's own implied
  // value rather than by TVL alone, so a smaller protocol in a richly priced category can outrank a
  // larger one the market prices thinly. Never a replacement for a watchlist row.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .map((p) => ({ p, implied: score(p).implied }))
    .sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const e of early) chosen.set(e.p.slug, e.p);

  const scored = [...chosen.values()].map((p) => ({ p, ...score(p) }));
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      category_multiple: s.categoryMultiple,
      category_peers: s.categoryPeers,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      breadth_multiplier: round4(s.breadthMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** A dollar figure as a reader writes it: $12, $1.50, $0.25. */
function usd(n: number): string {
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

/** What one transaction costs on a chain: mainnet is dear, L2s and alt-L1s are cheap. */
function gasFor(chain: string): { setup: number; action: number; weekly: number; asset: string } {
  if (chain === 'Ethereum') return { setup: 15, action: 12, weekly: 6, asset: 'ETH' };
  if (['Solana', 'Sui', 'Aptos', 'Near', 'Tron', 'TON', 'Sei', 'Injective', 'Stellar'].includes(chain)) {
    return { setup: 1, action: 0.5, weekly: 0.25, asset: "the chain's gas token" };
  }
  return { setup: 3, action: 1.5, weekly: 0.75, asset: "ETH or the chain's gas token" };
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 2_500_000_000) return 400;
  if (p.tvl_usd >= 500_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 25_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** A category's three moves: the main position, the second action, and the weekly qualifying action. */
function planFor(p: SnapshotProtocol, capital: number, chain: string): { main: string; second: string; weekly: string } {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const cap = usd(capital);
  if (c.includes('liquid restaking') || c.includes('restaking') || c.includes('restaked')) {
    return {
      main: `Stake ${cap} of the chain's staking asset through ${name} on ${chain} and keep the restaking receipt token in the same wallet.`,
      second: `Deposit the receipt token into one ${name} vault or pool it names, so the same stake earns a second line of activity.`,
      weekly: 'claim any rewards and restake them',
    };
  }
  if (c.includes('liquid staking') || c.includes('staking')) {
    return {
      main: `Stake ${cap} of ${chain}'s staking asset through ${name} and hold the liquid staking token it issues.`,
      second: `Use the staking token once as collateral or in a pool inside ${name}'s own app, then leave it there for the hold.`,
      weekly: 'claim staking rewards and restake them',
    };
  }
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('uncollateralized')) {
    return {
      main: `Supply ${cap} of USDC to ${name} on ${chain} as collateral and leave the supply position open.`,
      second: `Borrow about 40% of the supplied value in the same market and re-supply it once, so the wallet shows both sides of the book.`,
      weekly: 'top the collateral up or repay a slice of the borrow',
    };
  }
  if (c.includes('dex') || c.includes('liquidity')) {
    return {
      main: `Provide ${cap} of liquidity, half USDC and half the pool's other asset, to ${name}'s main pool on ${chain}.`,
      second: `Stake the pool receipt in ${name}'s farm or gauge if it offers one, so the position is counted as active, not parked.`,
      weekly: 'claim the pool fees and add them back to the position',
    };
  }
  if (c.includes('bridge')) {
    return {
      main: `Bridge ${cap} of USDC from Ethereum to ${chain} through ${name}, then open its app on the far side.`,
      second: `Make one return trip with a smaller amount, about a fifth of the first, so the wallet has crossed in both directions.`,
      weekly: 'bridge one small transfer',
    };
  }
  if (c.includes('curator') || c.includes('allocator') || c.includes('basis')) {
    return {
      main: `Deposit ${cap} of USDC into a ${name} vault on ${chain} and keep the vault shares in the farming wallet.`,
      second: `Split a second, smaller deposit, about a third as much, into another ${name} vault, so the wallet is not riding on one strategy.`,
      weekly: 'check the vault allocation and claim any distribution',
    };
  }
  if (c.includes('yield') || c.includes('farm') || c.includes('leveraged')) {
    return {
      main: `Deposit ${cap} of USDC into ${name}'s main vault on ${chain} and keep the shares it issues.`,
      second: `Turn on auto-compounding if the vault offers it, or set a calendar note to compound by hand each week.`,
      weekly: 'compound the yield back into the vault',
    };
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) {
    return {
      main: `Deposit ${cap} of USDC as margin on ${name} and open one small position hedged against a spot holding.`,
      second: `Place and cancel one limit order away from the market, so the wallet shows order-book activity as well as a fill.`,
      weekly: 'trade one small hedged position',
    };
  }
  if (c.includes('prediction')) {
    return {
      main: `Fund ${cap} on ${name} and take one position in its most liquid market.`,
      second: `Take a second, smaller position in a different market, so the wallet is not a single bet.`,
      weekly: 'trade one position in a new market',
    };
  }
  if (c.includes('rwa') || c.includes('stable') || c.includes('anchor') || c.includes('btc')) {
    return {
      main: `Mint or deposit ${cap} of the protocol's yield asset through ${name} on ${chain} and hold it in the farming wallet.`,
      second: `Move a third of the position into a second ${name} product or market it lists, keeping the rest where it was minted.`,
      weekly: 'claim the yield the asset pays',
    };
  }
  if (c.includes('insurance')) {
    return {
      main: `Buy ${cap} of cover from ${name} on ${chain} for the longest term it offers and keep the policy NFT or receipt.`,
      second: `Stake a smaller amount into ${name}'s capital pool if it has one, so the wallet also supplies cover.`,
      weekly: 'check the cover is still in force',
    };
  }
  if (c.includes('chain')) {
    return {
      main: `Bridge ${cap} of USDC onto ${chain} and make ${name}'s own app the first place the wallet transacts.`,
      second: `Use two more apps on ${chain} in the same week, one swap and one deposit, so the wallet reads as a resident, not a passer-by.`,
      weekly: 'make two transactions on the chain',
    };
  }
  if (c.includes('payments') || c.includes('card')) {
    return {
      main: `Fund ${cap} on ${name} and route one real payment or transfer through it on ${chain}.`,
      second: `Keep a standing balance of about a fifth of the deposit on ${name} instead of sweeping it back out.`,
      weekly: 'route one payment through it',
    };
  }
  if (c.includes('privacy')) {
    return {
      main: `Deposit ${cap} of USDC into ${name}'s shielded pool on ${chain} through its own interface.`,
      second: `Make one shielded transfer to a second wallet of your own, following ${name}'s own guide for the note.`,
      weekly: 'make one shielded transfer',
    };
  }
  if (c.includes('indexes') || c.includes('index')) {
    return {
      main: `Buy ${cap} of ${name}'s index token on ${chain} and hold it in the farming wallet.`,
      second: `Add a smaller second purchase, about a third as much, a week later, so the wallet shows more than one entry.`,
      weekly: 'add a small top-up purchase',
    };
  }
  if (c.includes('governance')) {
    return {
      main: `Deposit ${cap} of USDC into ${name} on ${chain} and register the wallet for its incentive programme from inside the app.`,
      second: `Take part in the first governance or incentive action ${name} offers this wallet, however small.`,
      weekly: 'check for a new incentive action and take it',
    };
  }
  if (c.includes('otc') || c.includes('marketplace')) {
    return {
      main: `Fund ${cap} on ${name} and complete one trade at the listed price on ${chain}.`,
      second: `List one small order of your own and leave it open for the week, so the wallet shows both sides of the market.`,
      weekly: 'complete one small trade',
    };
  }
  return {
    main: `Deposit ${cap} of USDC into ${name} on ${chain} and keep the position open in the farming wallet.`,
    second: `Register the wallet in ${name}'s own points or rewards page, from inside its app, so the position above is credited.`,
    weekly: 'make one qualifying deposit, swap or vote',
  };
}

/**
 * A protocol's farm plan: five or six steps, each an action with a cost and a time, built from the
 * protocol's own record — its category's moves, its first chain's gas, capital scaled to its TVL and a
 * hold scaled to its age. No two categories share a plan, and no name is written by hand.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const plan = planFor(p, capital, chain);
  return [
    {
      text: `Open a fresh wallet for ${p.name} alone, back its seed phrase up offline, and fund it with ${gas.asset} on ${chain}; never farm from a wallet that holds other funds.`,
      cost: `about ${usd(gas.setup)} of gas to fund and make the first transaction`,
      time: '10 minutes',
    },
    {
      text: plan.main,
      cost: `${usd(capital)} of capital plus about ${usd(gas.action)} of gas on ${chain}`,
      time: '20 minutes to set up',
    },
    {
      text: plan.second,
      cost: `about ${usd(gas.action)} of gas, and no new capital unless the step says so`,
      time: '15 minutes',
    },
    {
      text: `Every week of the hold, ${plan.weekly} on ${p.name}, so the wallet is active in each weekly snapshot the protocol takes.`,
      cost: `about ${usd(gas.weekly)} of gas a week on ${chain}`,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position untouched for at least ${hold} days; a farm younger than that is one snapshot deep and reads as a drive-by.`,
      cost: `the ${usd(capital)} stays in the position for the whole hold`,
      time: `${hold} days`,
    },
    {
      text: `When the hold ends, open ${p.name}'s own points or rewards page, screenshot the balance for your farm log, and unwind only through the protocol's own app.`,
      cost: 'nothing to check, and never pay anyone to claim, unlock or boost a reward',
      time: '15 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    category_multiple: row.model.category_multiple,
    category_peers: row.model.category_peers,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const market = marketMultiples(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  // The multiples the board actually uses, one per category it carries, for the model panel.
  const used = new Map<string, CategoryMultiple>();
  for (const r of board) {
    const key = r.category ?? '';
    if (!used.has(key)) {
      const entry = r.category !== null ? market.byCategory.get(r.category) : undefined;
      used.set(key, {
        category: r.category,
        multiple: entry !== undefined ? entry.multiple : market.global,
        peers: entry !== undefined ? entry.peers : market.peers,
      });
    }
  }
  const multiples = [...used.values()].sort((a, b) => {
    const an = a.category ?? '￿';
    const bn = b.category ?? '￿';
    return an < bn ? -1 : an > bn ? 1 : 0;
  });
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    global_multiple: market.global,
    live_peers: market.peers,
    multiples,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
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
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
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

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
