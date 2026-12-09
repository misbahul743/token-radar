// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board, a filterable and sortable table, a per-protocol detail drawer with the model's
// own inputs, and the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  // A row's tag is exact from the data: watchlist rows all sit at or above the snapshot's TVL floor,
  // and every early row the radar adds sits below it.
  var state = { q: '', category: 'all', chain: 'all', segment: 'all', minTvl: 0, tab: 'pre-token', sort: 'implied', dir: -1, selected: null };

  var usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usdFmt.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return 'x' + Number(n).toFixed(n < 0.1 ? 3 : 2); }
  function usd(n) { return Number.isInteger(n) ? '$' + n : '$' + n.toFixed(2); }

  // The model in one function: the page recomputes a row from the snapshot figures and checks the
  // number board.json carries, so the page's code and the board's data are visibly the same arithmetic.
  function impliedOf(row, model) {
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    var breadth = 1 + model.breadth_per_chain * Math.min(Math.max((row.chains || []).length - 1, 0), model.breadth_max_extra);
    return Math.max(1, Math.round(row.tvl_usd * row.category_multiple * growthMult * maturity * breadth));
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // The farm plan is the same derivation lib/model.ts writes to board.json: the category's moves, the
  // first chain's gas, capital scaled to TVL and a hold scaled to age. No name is special-cased, and
  // this port is line-for-line the same plan, so the detail view and board.json never disagree.
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function gasFor(chain) {
    if (chain === 'Ethereum') return { setup: 15, action: 12, weekly: 6, asset: 'ETH' };
    if (['Solana', 'Sui', 'Aptos', 'Near', 'Tron', 'TON', 'Sei', 'Injective', 'Stellar'].indexOf(chain) >= 0) return { setup: 1, action: 0.5, weekly: 0.25, asset: "the chain's gas token" };
    return { setup: 3, action: 1.5, weekly: 0.75, asset: "ETH or the chain's gas token" };
  }
  function capitalFor(p) {
    if (p.tvl_usd >= 2.5e9) return 400;
    if (p.tvl_usd >= 5e8) return 250;
    if (p.tvl_usd >= 1e8) return 150;
    if (p.tvl_usd >= 2.5e7) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function planFor(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    var cap = usd(capital);
    function has() { for (var i = 0; i < arguments.length; i++) if (c.indexOf(arguments[i]) >= 0) return true; return false; }
    if (has('liquid restaking', 'restaking', 'restaked')) return {
      main: "Stake " + cap + " of the chain's staking asset through " + name + " on " + chain + " and keep the restaking receipt token in the same wallet.",
      second: "Deposit the receipt token into one " + name + " vault or pool it names, so the same stake earns a second line of activity.",
      weekly: 'claim any rewards and restake them' };
    if (has('liquid staking', 'staking')) return {
      main: "Stake " + cap + " of " + chain + "'s staking asset through " + name + " and hold the liquid staking token it issues.",
      second: "Use the staking token once as collateral or in a pool inside " + name + "'s own app, then leave it there for the hold.",
      weekly: 'claim staking rewards and restake them' };
    if (has('lend', 'cdp', 'collateral', 'uncollateralized')) return {
      main: "Supply " + cap + " of USDC to " + name + " on " + chain + " as collateral and leave the supply position open.",
      second: "Borrow about 40% of the supplied value in the same market and re-supply it once, so the wallet shows both sides of the book.",
      weekly: 'top the collateral up or repay a slice of the borrow' };
    if (has('dex', 'liquidity')) return {
      main: "Provide " + cap + " of liquidity, half USDC and half the pool's other asset, to " + name + "'s main pool on " + chain + ".",
      second: "Stake the pool receipt in " + name + "'s farm or gauge if it offers one, so the position is counted as active, not parked.",
      weekly: 'claim the pool fees and add them back to the position' };
    if (has('bridge')) return {
      main: "Bridge " + cap + " of USDC from Ethereum to " + chain + " through " + name + ", then open its app on the far side.",
      second: "Make one return trip with a smaller amount, about a fifth of the first, so the wallet has crossed in both directions.",
      weekly: 'bridge one small transfer' };
    if (has('curator', 'allocator', 'basis')) return {
      main: "Deposit " + cap + " of USDC into a " + name + " vault on " + chain + " and keep the vault shares in the farming wallet.",
      second: "Split a second, smaller deposit, about a third as much, into another " + name + " vault, so the wallet is not riding on one strategy.",
      weekly: 'check the vault allocation and claim any distribution' };
    if (has('yield', 'farm', 'leveraged')) return {
      main: "Deposit " + cap + " of USDC into " + name + "'s main vault on " + chain + " and keep the shares it issues.",
      second: "Turn on auto-compounding if the vault offers it, or set a calendar note to compound by hand each week.",
      weekly: 'compound the yield back into the vault' };
    if (has('perpetual', 'derivative', 'options')) return {
      main: "Deposit " + cap + " of USDC as margin on " + name + " and open one small position hedged against a spot holding.",
      second: "Place and cancel one limit order away from the market, so the wallet shows order-book activity as well as a fill.",
      weekly: 'trade one small hedged position' };
    if (has('prediction')) return {
      main: "Fund " + cap + " on " + name + " and take one position in its most liquid market.",
      second: "Take a second, smaller position in a different market, so the wallet is not a single bet.",
      weekly: 'trade one position in a new market' };
    if (has('rwa', 'stable', 'anchor', 'btc')) return {
      main: "Mint or deposit " + cap + " of the protocol's yield asset through " + name + " on " + chain + " and hold it in the farming wallet.",
      second: "Move a third of the position into a second " + name + " product or market it lists, keeping the rest where it was minted.",
      weekly: 'claim the yield the asset pays' };
    if (has('insurance')) return {
      main: "Buy " + cap + " of cover from " + name + " on " + chain + " for the longest term it offers and keep the policy NFT or receipt.",
      second: "Stake a smaller amount into " + name + "'s capital pool if it has one, so the wallet also supplies cover.",
      weekly: 'check the cover is still in force' };
    if (has('chain')) return {
      main: "Bridge " + cap + " of USDC onto " + chain + " and make " + name + "'s own app the first place the wallet transacts.",
      second: "Use two more apps on " + chain + " in the same week, one swap and one deposit, so the wallet reads as a resident, not a passer-by.",
      weekly: 'make two transactions on the chain' };
    if (has('payments', 'card')) return {
      main: "Fund " + cap + " on " + name + " and route one real payment or transfer through it on " + chain + ".",
      second: "Keep a standing balance of about a fifth of the deposit on " + name + " instead of sweeping it back out.",
      weekly: 'route one payment through it' };
    if (has('privacy')) return {
      main: "Deposit " + cap + " of USDC into " + name + "'s shielded pool on " + chain + " through its own interface.",
      second: "Make one shielded transfer to a second wallet of your own, following " + name + "'s own guide for the note.",
      weekly: 'make one shielded transfer' };
    if (has('indexes', 'index')) return {
      main: "Buy " + cap + " of " + name + "'s index token on " + chain + " and hold it in the farming wallet.",
      second: "Add a smaller second purchase, about a third as much, a week later, so the wallet shows more than one entry.",
      weekly: 'add a small top-up purchase' };
    if (has('governance')) return {
      main: "Deposit " + cap + " of USDC into " + name + " on " + chain + " and register the wallet for its incentive programme from inside the app.",
      second: "Take part in the first governance or incentive action " + name + " offers this wallet, however small.",
      weekly: 'check for a new incentive action and take it' };
    if (has('otc', 'marketplace')) return {
      main: "Fund " + cap + " on " + name + " and complete one trade at the listed price on " + chain + ".",
      second: "List one small order of your own and leave it open for the week, so the wallet shows both sides of the market.",
      weekly: 'complete one small trade' };
    return {
      main: "Deposit " + cap + " of USDC into " + name + " on " + chain + " and keep the position open in the farming wallet.",
      second: "Register the wallet in " + name + "'s own points or rewards page, from inside its app, so the position above is credited.",
      weekly: 'make one qualifying deposit, swap or vote' };
  }
  function stepText(step) {
    var s = step.text + ' Cost: ' + step.cost + '. Time: ' + step.time + '.';
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + " Hold the position and check the protocol's own page.";
    return s;
  }
  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var gas = gasFor(chain);
    var plan = planFor(p, capital, chain);
    var weeks = Math.ceil(hold / 7);
    var halfway = Math.max(7, Math.floor(hold / 2));
    var gasTotal = gas.setup + 2 * gas.action + weeks * gas.weekly;
    var wide = (p.chains || []).length >= 3;
    var cadence = [];
    for (var w = 1; w <= weeks; w++) cadence.push('day ' + w * 7);
    return [
      { text: "Day 0, verify before you fund: from " + p.name + "'s own site (never a search ad or a DM link), confirm it still records no token, read its points or rewards terms for eligibility and snapshot rules, and write down three exit triggers: TVL down 30% in a week, any exploit or pause, or the programme ending.",
        cost: 'nothing; this step is what keeps the other seven honest', time: '20 minutes today' },
      { text: "Then open a fresh wallet for " + p.name + " alone, back its seed phrase up offline, fund it with " + gas.asset + " on " + chain + ", and register the wallet on " + p.name + "'s own points or rewards page; never farm from a wallet that holds other funds.",
        cost: "about " + usd(gas.setup) + " of gas to fund and register", time: '15 minutes today' },
      { text: plan.main, cost: usd(capital) + " of capital plus about " + usd(gas.action) + " of gas on " + chain, time: '20 minutes to set up' },
      { text: plan.second, cost: "about " + usd(gas.action) + " of gas, and no new capital unless the step says so", time: '15 minutes' },
      { text: wide
          ? "On " + cadence.join(', ') + ": " + plan.weekly + " on " + p.name + "; in alternate weeks also make one small transaction on " + p.chains[1] + ", the protocol's second chain, so the wallet is active in each weekly snapshot on more than one chain."
          : "On " + cadence.join(', ') + ": " + plan.weekly + " on " + p.name + ", so the wallet is active in each weekly snapshot the protocol takes. Put the dates in a calendar now, not from memory.",
        cost: "about " + usd(gas.weekly) + " of gas a week on " + chain + ", " + usd(gas.weekly * weeks) + " across the whole hold", time: '10 minutes a week' },
      { text: "At day " + halfway + ", the halfway check: open " + p.name + "'s points or rewards page, confirm the position and the weekly actions are credited, screenshot the balance for the farm log, and fix any missed week before it becomes two.",
        cost: 'nothing to check; never pay anyone to restore, unlock or boost a balance', time: '10 minutes' },
      { text: "Hold the position for the rest of the " + hold + " days unless a day-0 exit trigger fires; a farm younger than that is one snapshot deep and reads as a drive-by, but no points programme is worth riding through an exploit.",
        cost: "the " + usd(capital) + " stays in the position for the whole hold", time: hold + ' days in total' },
      { text: "When the hold ends, unwind only through " + p.name + "'s own app and close the log: the whole farm cost about " + usd(gasTotal) + " of gas on " + chain + " plus the " + usd(capital) + " of capital, which comes back out with the position.",
        cost: "about " + usd(gasTotal) + " of gas all-in, " + usd(capital) + " of capital returned on unwind", time: '15 minutes at the end' }
    ].map(stepText);
  }

  function isWatch(r) { return r.tvl_usd >= DATA.floor_usd; }

  // Reading aids derived from the row's own figures, never from its name: momentum, staying
  // power, spread, newness. At most two show, strongest signal first.
  function signals(r) {
    var out = [];
    if (r.change_7d !== null && r.change_7d >= 5) out.push(['RISING', 'sig-rise']);
    if (r.age_days !== null && r.age_days >= 730) out.push(['ESTABLISHED', 'sig-est']);
    if ((r.chains || []).length >= 5) out.push(['MULTI-CHAIN', 'sig-wide']);
    if (r.age_days !== null && r.age_days < 90) out.push(['NEW', 'sig-new']);
    if (r.change_7d !== null && r.change_7d <= -15) out.push(['FADING', 'sig-fade']);
    return out.slice(0, 2);
  }

  // The farm queue: the board's answer to "what do I farm next" as one diversified shortlist.
  // Walk the ranking and take the strongest row of each category not yet picked, preferring a
  // first chain not yet picked, until five farms stand; totals price the whole queue.
  function farmQueue() {
    var picks = [], cats = {}, chains = {};
    function take(r) { picks.push(r); cats[r.category || 'Other'] = true; chains[chainOf(r)] = true; }
    DATA.rows.forEach(function (r) {
      if (picks.length < 5 && !cats[r.category || 'Other'] && !chains[chainOf(r)]) take(r);
    });
    DATA.rows.forEach(function (r) {
      if (picks.length < 5 && picks.indexOf(r) < 0 && !cats[r.category || 'Other']) take(r);
    });
    var capital = 0, gas = 0, minutes = 0;
    picks.forEach(function (r) { capital += r.farm.capital_usd; gas += r.farm.gas_usd; minutes += r.farm.weekly_minutes; });
    return el('section', { class: 'queue' },
      el('div', { class: 'queue-head' },
        el('h2', { text: 'Start here: this week\u2019s farm queue' }),
        el('span', { class: 'sub', text: 'The five strongest farms that do not repeat a category, priced as one queue: ' + usd(capital) + ' of capital (returned on unwind), about ' + usd(Math.round(gas * 100) / 100) + ' of gas all-in, ' + minutes + ' minutes a week. Select a card for its eight-step plan.' })
      ),
      el('div', { class: 'queue-cards' }, picks.map(function (r) {
        return el('button', { class: 'qcard', type: 'button', onclick: function () { openDetail(r.slug); } },
          el('span', { class: 'qrank num', text: '#' + r.rank }),
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + chainOf(r) }),
          el('span', { class: 'num qvalue', text: fmtUsd(r.implied_value_usd) + ' implied' }),
          el('span', { class: 'sub num', text: usd(r.farm.capital_usd) + ' + ~' + usd(r.farm.gas_usd) + ' gas \u00b7 ' + r.farm.hold_days + 'd hold' })
        );
      }))
    );
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('segment')) state.segment = params.get('segment');
    if (params.get('min')) state.minTvl = Number(params.get('min')) || 0;
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.segment !== 'all') params.set('segment', state.segment);
    if (state.minTvl > 0) params.set('min', String(state.minTvl));
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.segment === 'watchlist' && !isWatch(r)) return false;
      if (state.segment === 'early' && isWatch(r)) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'rank') { av = a.rank; bv = b.rank; return state.dir * (av - bv) || (a.slug < b.slug ? -1 : 1); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'multiple') { av = a.category_multiple; bv = b.category_multiple; }
      else if (key === 'farm') { av = a.farm.capital_usd + a.farm.gas_usd; bv = b.farm.capital_usd + b.farm.gas_usd; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'TOKEN RADAR' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index' }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: 'Pre-token protocols, ranked by what their launch would be worth' }),
        el('p', { text: 'Every protocol here records no token yet. Each is priced by the multiple the market already pays for tokenised protocols in its own category, read off this same snapshot: TVL x category multiple, adjusted for seven-day growth, for how long it has run tokenless, and for how many chains it spans. The watchlist of ' + DATA.watchlist_size + ' is the floor; below it the radar ranks every one of the ' + DATA.early_size + ' early protocols, none cut. Every row also prices its own farm: capital, gas and hold. Implied value is a model, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Global mcap/TVL median' }), el('b', { text: fmtMult(DATA.global_multiple) })),
        el('div', { class: 'fact' }, el('span', { text: 'Tokenised peers priced' }), el('b', { text: String(DATA.live_peers) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live-token protocols set aside' }), el('b', { text: String(DATA.live_size) }))
      )
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (acc, r) { return acc.concat(r.chains || []); }, []))).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    function select(id, label, values, current, onchange, allLabel) {
      var sel = el('select', { id: id, 'aria-label': label },
        el('option', { value: 'all', text: allLabel || 'All' }),
        values.map(function (v) {
          var value = Array.isArray(v) ? v[0] : v;
          return el('option', { value: value, text: Array.isArray(v) ? v[1] : v, selected: String(value) === String(current) ? 'selected' : null });
        })
      );
      sel.addEventListener('change', function () { onchange(sel.value); writeHash(); render(); });
      return el('div', { class: 'field' }, el('label', { for: id, text: label }), sel);
    }
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; render(); } });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      select('category', 'Category', categories, state.category, function (v) { state.category = v; }, 'All categories'),
      select('chain', 'Chain', chains, state.chain, function (v) { state.chain = v; }, 'All chains'),
      select('segment', 'Segment', [['watchlist', 'Watchlist only'], ['early', 'Early only']], state.segment, function (v) { state.segment = v; }, 'Watchlist + early'),
      select('min', 'Minimum TVL', [['10000000', '$10M+'], ['25000000', '$25M+'], ['50000000', '$50M+'], ['100000000', '$100M+']], state.minTvl || 'all', function (v) { state.minTvl = v === 'all' ? 0 : Number(v); }, 'Any TVL'),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      el('span', { class: 'count', text: state.tab === 'pre-token' ? rows().length + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' || key === 'rank' || key === 'farm' ? 1 : -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category or chain to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.segment = 'all'; state.minTvl = 0; writeHash(); render(); } })
      ));
    }
    var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num rank' + (r.rank <= 3 ? ' top' : ''), text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', null, r.name + ' ', el('span', { class: 'tag ' + (isWatch(r) ? 'watch' : 'early'), text: isWatch(r) ? 'WATCHLIST' : 'EARLY' }),
            signals(r).map(function (s) { return el('span', { class: 'tag ' + s[1], text: s[0] }); })),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') : 'an unnamed chain') })
        )),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'num', text: fmtMult(r.category_multiple) }),
        el('td', null, el('div', { class: 'farmcell' },
          el('span', { class: 'num', text: usd(r.farm.capital_usd) + ' + ~' + usd(r.farm.gas_usd) + ' gas' }),
          el('span', { class: 'sub', text: r.farm.hold_days + 'd hold \u00b7 ' + r.farm.weekly_minutes + ' min/week' })
        )),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }),
          el('span', { class: 'sub range', text: fmtUsd(r.implied_low_usd) + ' – ' + fmtUsd(r.implied_high_usd) })
        ))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('multiple', 'Cat. x'),
            sortHeader('farm', 'Farm cost'),
            sortHeader('implied', 'Implied value')
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'status live', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Live token: these protocols already trade, so their market cap is a fact, not a model. They are set aside from the pre-token ranking, and their mcap/TVL ratios are the peers that price the board.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody
        )
      )
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var multRows = DATA.multiples.map(function (x) {
      return el('div', { class: 'mult' },
        el('span', { text: x.category || 'Uncategorised' }),
        el('b', { class: 'num', text: fmtMult(x.multiple) }),
        el('span', { class: 'sub', text: x.peers + (x.peers === 1 ? ' peer' : ' peers') })
      );
    });
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', { class: 'sub', text: 'Model ' + DATA.model_version + '. Every protocol that records a market cap in this snapshot gives one mcap/TVL observation, winsorised to [' + m.peer_ratio_floor + ', ' + m.peer_ratio_cap + '] before any statistic is taken: a token trading at hundreds of times a sliver of TVL is one thin quote, so it counts as a strong quote, never an unbounded one that pins its whole category to the cap. A category is then priced at its tokenised peers\' median, pulled toward the global median (' + fmtMult(DATA.global_multiple) + ' across ' + DATA.live_peers + ' peers) by ' + m.shrink_k + ' pseudo-peers and clamped to [' + m.multiple_floor + ', ' + m.multiple_cap + ']. No protocol name is special-cased.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl x category_multiple x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') x (1 + ' + m.breadth_per_chain + ' x min(chains - 1, ' + m.breadth_max_extra + ')) )'
      ),
      el('div', { class: 'mults' }, multRows),
      el('p', { class: 'sub', text: 'Age is the time since the protocol was first listed: how long it has run with no token. An unlisted age uses ' + m.unknown_age_days + ' days. Below the watchlist floor the radar ranks every rankable pre-token protocol in the snapshot (' + DATA.early_size + ' rows, complete, none cut at an arbitrary count), and live-token protocols are set aside at their market values, never mixed into the ranking.' }),
      el('p', { class: 'sub', text: 'Each row also carries a range: the same formula priced at its category\'s first and third quartile multiples, shrunk and clamped exactly like the median. The ranking never uses the range; it shows how unevenly the market prices the category, so a single number is never asked to carry more certainty than the snapshot holds.' }),
      el('p', { class: 'sub', text: 'What the model cannot see, it does not claim: points programmes, team, audits and whether a token ever comes are not in this snapshot, so every farm plan starts by verifying them on the protocol\'s own site and sets exit triggers before any capital moves. A protocol here records no token in the snapshot; that is a record, not proof.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  // The value range as one picture: a log-scale track, the quartile band across it, and the point
  // estimate marked inside its own band. The band is the same formula at the category's first and
  // third quartile multiples, so a wide band means the market prices this category unevenly.
  function rangeBlock(row) {
    var lo = Math.max(1, row.implied_low_usd * 0.8);
    var hi = row.implied_high_usd * 1.25;
    function pos(v) {
      var t = (Math.log(v) - Math.log(lo)) / (Math.log(hi) - Math.log(lo));
      return Math.min(100, Math.max(0, t * 100));
    }
    var band = el('div', { class: 'rangeband', 'aria-hidden': 'true', style: 'left:' + pos(row.implied_low_usd).toFixed(1) + '%;width:' + Math.max(2, pos(row.implied_high_usd) - pos(row.implied_low_usd)).toFixed(1) + '%' });
    var mark = el('div', { class: 'rangemark', 'aria-hidden': 'true', style: 'left:' + pos(row.implied_value_usd).toFixed(1) + '%' });
    return el('div', { class: 'rangeblock' },
      el('div', { class: 'rangehead' },
        el('span', { text: 'Implied range at the category quartiles (' + fmtMult(row.multiple_p25) + ' – ' + fmtMult(row.multiple_p75) + ')' }),
        el('b', { class: 'num', text: fmtUsd(row.implied_low_usd) + ' – ' + fmtUsd(row.implied_high_usd) })
      ),
      el('div', { class: 'rangetrack' }, band, mark)
    );
  }

  // Each adjustment as a bar against 1.00 (no effect): the reader sees at a glance whether this
  // row's rank is carried by its size, its growth, its age or its spread across chains.
  function factorBlock(row) {
    function factor(label, mult, note) {
      var pct = Math.min(100, Math.max(2, ((mult - 0.4) / 1.4) * 100));
      return el('div', { class: 'factor' },
        el('span', { class: 'factor-label', text: label }),
        el('div', { class: 'factor-track', 'aria-hidden': 'true' }, el('i', { style: 'width:' + pct.toFixed(1) + '%' })),
        el('b', { class: 'num', text: 'x' + Number(mult).toFixed(3) }),
        el('span', { class: 'sub', text: note })
      );
    }
    return el('div', { class: 'factors' },
      el('span', { class: 'factor-label head', text: 'What moves this row' }),
      factor('Growth', row.growth_multiplier, fmtPct(row.change_7d) + ' in seven days, half weight'),
      factor('Maturity', row.maturity_multiplier, fmtAge(row.age_days) + ' run with no token'),
      factor('Breadth', row.breadth_multiplier, (row.chains || []).length + ((row.chains || []).length === 1 ? ' chain' : ' chains') + ' spanned')
    );
  }

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' - ' + (isWatch(row) ? 'watchlist' : 'early radar') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    var recomputed = impliedOf(row, DATA.model);
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', null, el('span', { text: 'Category multiple (' + row.category_peers + ' tokenised peers)' }), el('b', { class: 'num', text: fmtMult(row.category_multiple) })),
        el('div', null, el('span', { text: 'Seven-day growth' }), el('b', { class: 'num', text: fmtPct(row.change_7d) })),
        el('div', null, el('span', { text: 'Growth multiplier' }), el('b', { class: 'num', text: String(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'Age with no token' }), el('b', { class: 'num', text: fmtAge(row.age_days) })),
        el('div', null, el('span', { text: 'Maturity multiplier' }), el('b', { class: 'num', text: String(row.maturity_multiplier) })),
        el('div', null, el('span', { text: 'Chains spanned' }), el('b', { class: 'num', text: String((row.chains || []).length) })),
        el('div', null, el('span', { text: 'Breadth multiplier' }), el('b', { class: 'num', text: String(row.breadth_multiplier) })),
        el('div', null, el('span', { text: 'Implied value' }), el('b', { class: 'num big', text: fmtUsd(row.implied_value_usd) }))
      ),
      el('p', { class: 'sub', text: 'Priced at ' + fmtMult(row.category_multiple) + ': the shrunk median of ' + row.category_peers + ' tokenised ' + (row.category || 'uncategorised') + ' peer' + (row.category_peers === 1 ? '' : 's') + ' in this snapshot (global median ' + fmtMult(DATA.global_multiple) + '). The page recomputes this row as ' + fmtUsd(recomputed) + (recomputed === row.implied_value_usd ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') + ' This is an estimate, not a price.' }),
      rangeBlock(row),
      factorBlock(row)
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('div', { class: 'chips' },
        el('span', { class: 'chip num', text: usd(row.farm.capital_usd) + ' capital' }),
        el('span', { class: 'chip num', text: '~' + usd(row.farm.gas_usd) + ' gas all-in' }),
        el('span', { class: 'chip num', text: row.farm.hold_days + '-day hold' }),
        el('span', { class: 'chip num', text: row.farm.weekly_minutes + ' min/week' }),
        el('span', { class: 'chip num', text: '8 steps' })
      ),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    if (state.tab === 'pre-token') shell.appendChild(farmQueue());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(modelPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
