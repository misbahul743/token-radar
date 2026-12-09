// Valuation and farming-plan model for protocols that have not issued a
// tradable token yet. Everything here is a pure function of the snapshot
// handed in by the entrypoint: no clock, no network, no randomness, so two
// runs over the same input produce byte-identical output.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string;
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

export interface ModelFactors {
  category_multiple: number;
  multiple_p25: number;
  multiple_p75: number;
  category_peers: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  age_days: number | null;
}

export interface FarmBudget {
  capital_usd: number;
  gas_usd: number;
  hold_days: number;
  weekly_minutes: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: string;
  age_days: number | null;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  model: ModelFactors;
  farm: FarmBudget;
  farm_steps: string[];
}

// ---------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

const roundTo = (value: number, places: number): number => {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
};

const wholeDollars = (value: number): number => Math.round(value);

// Linear-interpolation quantile over an already-sorted sample. The median is
// just quantile(sample, 0.5); using one routine keeps the centre and the
// quartiles consistent with each other.
function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const fraction = position - lower;
  return sorted[lower] * (1 - fraction) + sorted[upper] * fraction;
}

// ---------------------------------------------------------------------------
// Peer multiples
//
// A peer is a protocol whose token already trades, so the market has priced
// it against the capital locked in it. The ratio of market cap to TVL is the
// only valuation anchor available for a protocol without a token, so the
// model borrows that ratio from peers in the same category.
//
// Two guards keep thin data from dominating:
//   * each peer ratio is winsorised into [0.01, 5] before any statistic, so
//     one illiquid quote cannot pin a whole category to an extreme;
//   * a category statistic is shrunk toward the global statistic with a
//     fixed prior weight, so a category with a single peer mostly reflects
//     the overall market and only earns its own multiple as peers accumulate.
// ---------------------------------------------------------------------------

const RATIO_FLOOR = 0.01;
const RATIO_CEILING = 5;
const PRIOR_WEIGHT = 4;
const MULTIPLE_CAP = 2;

interface CategoryStats {
  peers: number;
  multiple: number;
  low: number;
  high: number;
}

// Versioned redeployments (a slug ending in -v2, -v3, ...) are the same
// product wearing a new contract set. Counting both would double-weight one
// team in the peer set and double-list it on the board, so they are folded
// away everywhere below.
const isVersionedSlug = (slug: string): boolean => /-v\d+$/.test(slug);

function peerRatios(protocols: SnapshotProtocol[]): Map<string, number[]> {
  const byCategory = new Map<string, number[]>();
  for (const protocol of protocols) {
    // A non-zero market cap marks a live token. The snapshot writes -1 for
    // a token that trades but has no usable price; winsorising below pulls
    // that sentinel ratio up to the floor instead of dropping the peer.
    if (protocol.mcap_usd === null || protocol.mcap_usd === 0) continue;
    if (protocol.tvl_usd <= 0) continue;
    if (isVersionedSlug(protocol.slug)) continue;
    const ratio = clamp(protocol.mcap_usd / protocol.tvl_usd, RATIO_FLOOR, RATIO_CEILING);
    const bucket = byCategory.get(protocol.category);
    if (bucket) bucket.push(ratio);
    else byCategory.set(protocol.category, [ratio]);
  }
  for (const bucket of byCategory.values()) bucket.sort((a, b) => a - b);
  return byCategory;
}

function shrinkToward(sampleValue: number, globalValue: number, peers: number): number {
  return (peers * sampleValue + PRIOR_WEIGHT * globalValue) / (peers + PRIOR_WEIGHT);
}

interface BuiltStats {
  stats: Map<string, CategoryStats>;
  globalPeers: number;
  globalMultiple: number;
  globalLow: number;
  globalHigh: number;
}

function buildCategoryStats(protocols: SnapshotProtocol[]): BuiltStats {
  const grouped = peerRatios(protocols);
  const everything: number[] = [];
  for (const bucket of grouped.values()) everything.push(...bucket);
  everything.sort((a, b) => a - b);

  const globalMedian = quantile(everything, 0.5);
  const globalLow = quantile(everything, 0.25);
  const globalHigh = quantile(everything, 0.75);

  const stats = new Map<string, CategoryStats>();
  for (const [category, bucket] of grouped) {
    const peers = bucket.length;
    stats.set(category, {
      peers,
      multiple: Math.min(MULTIPLE_CAP, shrinkToward(quantile(bucket, 0.5), globalMedian, peers)),
      low: shrinkToward(quantile(bucket, 0.25), globalLow, peers),
      high: shrinkToward(quantile(bucket, 0.75), globalHigh, peers),
    });
  }
  return {
    stats,
    globalPeers: everything.length,
    globalMultiple: globalMedian,
    globalLow,
    globalHigh,
  };
}

// Categories with no traded peer at all fall back to the global distribution
// wholesale; the peer count reported for them is the global sample size, so
// a reader can see the estimate rests on the whole market, not on nothing.
function statsFor(category: string, built: BuiltStats): CategoryStats {
  const found = built.stats.get(category);
  if (found) return found;
  return {
    peers: built.globalPeers,
    multiple: Math.min(MULTIPLE_CAP, built.globalMultiple),
    low: built.globalLow,
    high: built.globalHigh,
  };
}

// ---------------------------------------------------------------------------
// Per-protocol adjustment factors
// ---------------------------------------------------------------------------

// Weekly TVL movement is noisy, so it nudges rather than drives the value:
// half of the clamped percentage change, bounded to [-30%, +60%]. A missing
// reading is treated as flat instead of being invented.
function growthFactor(change7d: number | null): { pct: number; multiplier: number } {
  const pct = change7d === null ? 0 : change7d;
  const multiplier = 1 + clamp(pct, -60, 120) / 200;
  return { pct: roundTo(pct, 4), multiplier: roundTo(multiplier, 4) };
}

// Younger protocols have survived fewer market regimes, so their implied
// value is discounted on a straight ramp: 0.60 at launch, reaching 1.00
// after three years. An unknown listing date is scored as one year old,
// the middle of the ramp's early stretch, rather than as brand new.
const MATURITY_RAMP_DAYS = 1095;
const UNKNOWN_AGE_DAYS = 365;

function ageInDays(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const listed = Date.parse(`${listedAt.slice(0, 10)}T00:00:00Z`);
  const reference = Date.parse(`${asOf.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(listed) || Number.isNaN(reference)) return null;
  return Math.max(0, Math.round((reference - listed) / 86_400_000));
}

function maturityFactor(ageDays: number | null): number {
  const effective = ageDays === null ? UNKNOWN_AGE_DAYS : ageDays;
  const progress = clamp(effective / MATURITY_RAMP_DAYS, 0, 1);
  return roundTo(0.6 + 0.4 * progress, 4);
}

// Presence on more chains means more distribution and more chances that a
// future token reaches users where they already are. The bonus is two
// points per extra chain and stops at +20%, so chain count can help a
// ranking but never manufacture one.
function breadthFactor(chainCount: number): number {
  return roundTo(1 + Math.min(Math.max(chainCount - 1, 0), 10) * 0.02, 4);
}

// ---------------------------------------------------------------------------
// Farming budget
//
// The budget is what a small, patient account would actually commit: enough
// capital to register as a real user, gas for the transactions the plan
// calls for, and a holding window long enough to look like usage rather
// than a drive-by. Capital scales with protocol size because a position
// that is meaningful on a small protocol is invisible on a large one.
// ---------------------------------------------------------------------------

function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 400;
  if (tvlUsd >= 500_000_000) return 250;
  if (tvlUsd >= 100_000_000) return 150;
  if (tvlUsd >= 25_000_000) return 100;
  return 50;
}

// Categories where value compounds slowly (staking, restaking, vaults) get
// the longest window; fast-moving venues get the shortest, because extra
// weeks there add risk faster than they add signal.
const SLOW_CATEGORIES = new Set([
  'Liquid Staking',
  'Liquid Restaking',
  'Restaking',
  'Staking Pool',
  'Yield',
  'Yield Aggregator',
  'Onchain Capital Allocator',
  'Risk Curators',
  'RWA',
  'CDP',
]);

const FAST_CATEGORIES = new Set([
  'Dexs',
  'Derivatives',
  'Basis Trading',
  'Leveraged Farming',
  'Prediction Market',
  'Options',
  'Synthetics',
]);

function holdDaysFor(category: string): number {
  if (SLOW_CATEGORIES.has(category)) return 60;
  if (FAST_CATEGORIES.has(category)) return 30;
  return 45;
}

// Rough per-transaction cost on the protocol's home chain. Ethereum mainnet
// is priced an order of magnitude above rollups, and cheap high-throughput
// chains sit below the generic default. These are planning figures, not
// quotes: the plan re-checks them on day zero.
const CHEAP_CHAINS = new Set(['Solana', 'Sui', 'Stellar', 'TON', 'Tron', 'Aptos']);

function gasPerTransaction(chain: string): number {
  if (chain === 'Ethereum') return 3;
  if (CHEAP_CHAINS.has(chain)) return 0.25;
  return 0.75;
}

// The plan below makes roughly nine fixed transactions (funding, the core
// position, reviews, exit) plus one touch per week of the holding window.
function plannedTransactions(holdDays: number): number {
  return 9 + Math.ceil(holdDays / 7);
}

function budgetFor(protocol: SnapshotProtocol): FarmBudget {
  const holdDays = holdDaysFor(protocol.category);
  const homeChain = protocol.chains[0] ?? 'Ethereum';
  const gas = gasPerTransaction(homeChain) * plannedTransactions(holdDays);
  return {
    capital_usd: capitalFor(protocol.tvl_usd),
    gas_usd: roundTo(gas, 2),
    hold_days: holdDays,
    weekly_minutes: 10,
  };
}

// ---------------------------------------------------------------------------
// The eight-step plan
//
// Every plan is written for one named protocol on its home chain, with the
// money and minutes for each step stated up front. The first step is always
// verification against the protocol's own site, because a points programme
// that does not exist cannot be farmed, and three exit triggers are fixed
// before any capital moves so the decision to stop is never improvised.
// ---------------------------------------------------------------------------

const CORE_ACTION: Record<string, string> = {
  Dexs: 'provide a small two-sided liquidity position in a pair you already hold',
  Lending: 'supply a mainstream asset and borrow a modest amount against it',
  'Liquid Staking': 'stake through the protocol and hold the receipt token',
  'Liquid Restaking': 'restake a liquid staking token and keep the position untouched',
  Restaking: 'delegate stake to an operator the protocol lists',
  'Staking Pool': 'join a staking pool with a small, steady amount',
  Yield: 'deposit into the flagship vault rather than an exotic strategy',
  'Yield Aggregator': 'deposit into the flagship vault rather than an exotic strategy',
  Bridge: 'bridge a small amount in, use the destination side, then bridge back',
  'Canonical Bridge': 'bridge a small amount in, use the destination side, then bridge back',
  'Cross Chain Bridge': 'bridge a small amount in, use the destination side, then bridge back',
  Derivatives: 'open one small, well-collateralised position and close it cleanly',
  'Basis Trading': 'run one small hedged position and close it cleanly',
  CDP: 'open a conservative vault well above the liquidation ratio',
  RWA: 'hold the tokenised asset the protocol is built around',
  'Risk Curators': 'deposit into a curated vault with published risk parameters',
  'Onchain Capital Allocator': 'deposit into a curated vault with published risk parameters',
};

function coreActionFor(category: string): string {
  return CORE_ACTION[category] ?? 'use the core product the way a regular user would';
}

const money = (value: number): string => `$${value.toLocaleString('en-US')}`;

function planSteps(protocol: SnapshotProtocol, budget: FarmBudget): string[] {
  const homeChain = protocol.chains[0] ?? 'its home chain';
  const halfway = Math.floor(budget.hold_days / 2);
  const total = budget.capital_usd + budget.gas_usd;
  const weeklyTouches: number[] = [];
  for (let day = 14; day < budget.hold_days; day += 7) {
    if (day !== halfway) weeklyTouches.push(day);
  }
  const cadence = weeklyTouches.length > 0 ? weeklyTouches.join(', ') : 'each remaining week';

  return [
    `Day 0, verify before funding (about 20 minutes, no cost): open the official ${protocol.name} site from a bookmark you trust, confirm whether a points or rewards programme is actually running for this ${protocol.category} product, and write down its stated rules. Fix three exit triggers now: the programme ends or its terms change against small users, TVL falls by a third from today, or a security incident touches ${protocol.name}. If no programme exists, stop here and spend nothing.`,
    `Day 0, set up a dedicated wallet (about 15 minutes, ${money(budget.gas_usd)} of gas money): create a fresh wallet used only for ${protocol.name} on ${homeChain}, back the seed phrase up offline on paper, and fund it with ${money(budget.capital_usd)} of working capital plus ${money(budget.gas_usd)} earmarked for gas. Never reuse this wallet for unrelated experiments.`,
    `Day 1, take the core position (about 15 minutes): ${coreActionFor(protocol.category)} on ${homeChain}, sized near ${money(budget.capital_usd)}. Screenshot the position and note the entry date; a position you cannot prove later is a position that earns nothing.`,
    `Days 2-7, behave like a user (about ${budget.weekly_minutes} minutes this week): return once or twice to ${protocol.name}, check the position, and make one small genuine transaction if the product invites it. Avoid wash patterns: varied amounts and human timing only.`,
    `Day ${halfway}, halfway check (about 10 minutes): compare ${protocol.name} TVL and weekly change against day 0, re-read the programme rules for changes, and confirm the position is still healthy. If any exit trigger has fired, unwind now instead of finishing the plan out of stubbornness.`,
    `Days ${cadence}, steady cadence (about ${budget.weekly_minutes} minutes a week): keep the position in place, top up gas on ${homeChain} only if it runs low, and log each visit with its date. Consistency across the full ${budget.hold_days} days is the signal being bought, not transaction count.`,
    `Day ${budget.hold_days - 2}, trigger review (about 10 minutes): score the three exit triggers from day 0 honestly. Decide in writing whether to extend for another cycle, hold passively, or exit, before the window closes rather than after.`,
    `Day ${budget.hold_days}, close or roll (about 15 minutes): total committed budget was ${money(total)} (${money(budget.capital_usd)} capital plus ${money(budget.gas_usd)} gas) and roughly ${budget.weekly_minutes} minutes a week. Withdraw or roll into a fresh cycle only if the programme is still live and none of the exit triggers fired; otherwise take the capital back and record the outcome either way.`,
  ];
}

// ---------------------------------------------------------------------------
// Board construction
//
// Selection, in order:
//   * a protocol with a live token (market cap present, or a symbol already
//     trading) is not a pre-token opportunity and never ranks;
//   * custodial exchanges are excluded, because balances there are not
//     on-chain usage anyone can farm;
//   * versioned redeployments are folded into their parent product;
//   * every watchlist protocol ranks, and below the TVL floor every other
//     rankable pre-token protocol ranks too, so the early segment is the
//     complete set rather than a sample.
// Ranking is by implied value, descending, with slug as a deterministic
// tie-breaker.
// ---------------------------------------------------------------------------

export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const built = buildCategoryStats(snapshot.protocols);
  const watchlist = new Set(snapshot.watchlist);

  const candidates = snapshot.protocols.filter((protocol) => {
    if (protocol.mcap_usd !== null) return false;
    if (protocol.symbol !== null) return false;
    if (protocol.category === 'CEX') return false;
    if (isVersionedSlug(protocol.slug)) return false;
    if (protocol.tvl_usd <= 0) return false;
    if (watchlist.has(protocol.slug)) return true;
    return protocol.tvl_usd < snapshot.floor_usd;
  });

  const scored = candidates.map((protocol) => {
    const stats = statsFor(protocol.category, built);
    const growth = growthFactor(protocol.change_7d);
    const ageDays = ageInDays(protocol.listed_at, snapshot.as_of);
    const maturity = maturityFactor(ageDays);
    const breadth = breadthFactor(protocol.chains.length);
    const adjustments = growth.multiplier * maturity * breadth;

    const implied = protocol.tvl_usd * stats.multiple * adjustments;
    const impliedLow = protocol.tvl_usd * stats.low * adjustments;
    const impliedHigh = protocol.tvl_usd * stats.high * adjustments;
    const budget = budgetFor(protocol);

    const row: BoardRow = {
      rank: 0,
      slug: protocol.slug,
      name: protocol.name,
      category: protocol.category,
      chains: protocol.chains,
      tvl_usd: wholeDollars(protocol.tvl_usd),
      change_7d: protocol.change_7d === null ? null : roundTo(protocol.change_7d, 4),
      mcap_usd: protocol.mcap_usd,
      listed_at: protocol.listed_at,
      gecko_id: protocol.gecko_id,
      symbol: protocol.symbol,
      token_status: 'pre-token',
      age_days: ageDays,
      implied_value_usd: wholeDollars(implied),
      implied_low_usd: wholeDollars(impliedLow),
      implied_high_usd: wholeDollars(impliedHigh),
      model: {
        category_multiple: roundTo(stats.multiple, 4),
        multiple_p25: roundTo(stats.low, 4),
        multiple_p75: roundTo(stats.high, 4),
        category_peers: stats.peers,
        growth_pct: growth.pct,
        growth_multiplier: growth.multiplier,
        maturity_multiplier: maturity,
        breadth_multiplier: breadth,
        age_days: ageDays,
      },
      farm: budget,
      farm_steps: planSteps(protocol, budget),
    };
    return row;
  });

  scored.sort((a, b) => {
    if (b.implied_value_usd !== a.implied_value_usd) {
      return b.implied_value_usd - a.implied_value_usd;
    }
    return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
  });
  scored.forEach((row, index) => {
    row.rank = index + 1;
  });
  return scored;
}

// Summary figures the dashboard and README quote, derived from the same
// peer set the board used so the prose can never drift from the numbers.
export function peerSummary(protocols: SnapshotProtocol[]): {
  peers: number;
  globalMultiple: number;
} {
  const built = buildCategoryStats(protocols);
  return { peers: built.globalPeers, globalMultiple: roundTo(built.globalMultiple, 4) };
}
