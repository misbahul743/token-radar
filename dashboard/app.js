'use strict';

// Offline board viewer. All data arrives in window.RADAR_DATA from
// ../data.js, written beside the dashboard directory by the entrypoint
// (never inside it — the dossier is built from dashboard/ alone), so the
// page works from file:// with no server and no network. Filter, sort,
// and detail state
// round-trips through the URL hash, which makes any view linkable and lets
// screenshots be taken of an exact state.

const DATA = window.RADAR_DATA || { rows: [], watchlist: [] };
const ROWS = DATA.rows;
const WATCHLIST = new Set(DATA.watchlist);

const state = {
  search: '',
  segment: 'all',
  category: 'all',
  chain: 'all',
  minTvl: 0,
  sortKey: 'rank',
  sortDir: 1,
  detailSlug: null,
};

const $ = (id) => document.getElementById(id);
const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));

function money(value) {
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}k`;
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

const farmCost = (row) => row.farm.capital_usd + row.farm.gas_usd;
const segmentOf = (row) => (WATCHLIST.has(row.slug) ? 'watchlist' : 'early');

// ---------------------------------------------------------------------------
// Hash state
// ---------------------------------------------------------------------------

function readHash() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  state.search = params.get('q') || '';
  state.segment = params.get('segment') || 'all';
  state.category = params.get('category') || 'all';
  state.chain = params.get('chain') || 'all';
  state.minTvl = Number(params.get('minTvl') || 0);
  state.sortKey = params.get('sort') || 'rank';
  state.sortDir = params.get('dir') === 'desc' ? -1 : 1;
  state.detailSlug = params.get('detail');
}

function writeHash() {
  const params = new URLSearchParams();
  if (state.search) params.set('q', state.search);
  if (state.segment !== 'all') params.set('segment', state.segment);
  if (state.category !== 'all') params.set('category', state.category);
  if (state.chain !== 'all') params.set('chain', state.chain);
  if (state.minTvl > 0) params.set('minTvl', String(state.minTvl));
  if (state.sortKey !== 'rank') params.set('sort', state.sortKey);
  if (state.sortDir === -1) params.set('dir', 'desc');
  if (state.detailSlug) params.set('detail', state.detailSlug);
  const hash = params.toString();
  history.replaceState(null, '', hash ? `#${hash}` : location.pathname + location.search);
}

// ---------------------------------------------------------------------------
// Signals: a glanceable summary of the same inputs the model scored.
// ---------------------------------------------------------------------------

function signalsFor(row) {
  const tags = [];
  const change = row.change_7d;
  if (change !== null && change >= 10) tags.push(['good', `surging ${change.toFixed(0)}%/wk`]);
  else if (change !== null && change >= 2) tags.push(['good', `growing ${change.toFixed(1)}%/wk`]);
  else if (change !== null && change <= -15) tags.push(['bad', `sliding ${change.toFixed(0)}%/wk`]);
  else if (change !== null && change <= -5) tags.push(['warn', `cooling ${change.toFixed(1)}%/wk`]);

  if (row.chains.length >= 8) tags.push(['accent', `${row.chains.length} chains`]);
  else if (row.chains.length >= 4) tags.push(['', `${row.chains.length} chains`]);

  if (row.age_days !== null && row.age_days < 180) tags.push(['warn', 'very young']);
  else if (row.age_days !== null && row.age_days >= 1095) tags.push(['', 'seasoned']);

  if (segmentOf(row) === 'watchlist') tags.push(['accent', 'watchlist']);
  return tags;
}

const tagHtml = ([tone, label]) =>
  `<span class="tag ${tone}">${escapeHtml(label)}</span>`;

// ---------------------------------------------------------------------------
// Header and farm queue
// ---------------------------------------------------------------------------

function renderHeader() {
  const watchlistCount = ROWS.filter((row) => segmentOf(row) === 'watchlist').length;
  $('lede').textContent =
    `${ROWS.length} protocols with no tradable token, valued against ` +
    `${DATA.peerCount} traded peers (global median multiple ${DATA.globalMultiple}x TVL) ` +
    `from the ${DATA.asOf} snapshot. Each row carries a priced, dated farming plan.`;
  $('headline-stats').innerHTML = [
    ['Ranked', ROWS.length],
    ['Watchlist', watchlistCount],
    ['Early segment', ROWS.length - watchlistCount],
    ['Traded peers', DATA.peerCount],
  ].map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
  $('colophon').textContent =
    `Snapshot ${DATA.asOf} · ${DATA.source} · TVL floor ${money(DATA.floorUsd)} · ` +
    'Implied values are model estimates for shortlisting, not price predictions.';
}

function farmQueue() {
  const picked = [];
  const usedCategories = new Set();
  for (const row of ROWS) {
    if (usedCategories.has(row.category)) continue;
    picked.push(row);
    usedCategories.add(row.category);
    if (picked.length === 5) break;
  }
  return picked;
}

function renderQueue() {
  const queue = farmQueue();
  $('queue').innerHTML = queue.map((row) => `
    <li data-slug="${escapeHtml(row.slug)}" tabindex="0">
      <div class="queue-rank">#${row.rank} · ${escapeHtml(row.category)}</div>
      <div class="queue-name">${escapeHtml(row.name)}</div>
      <div class="queue-meta">${escapeHtml(row.chains[0] || '')} · implied ${money(row.implied_value_usd)} on ${money(row.tvl_usd)} TVL</div>
      <div class="queue-money"><strong>${money(farmCost(row))}</strong> all-in · ${row.farm.hold_days} days · ${row.farm.weekly_minutes} min/wk</div>
    </li>`).join('');

  const capital = queue.reduce((sum, row) => sum + row.farm.capital_usd, 0);
  const gas = queue.reduce((sum, row) => sum + row.farm.gas_usd, 0);
  const minutes = queue.reduce((sum, row) => sum + row.farm.weekly_minutes, 0);
  $('queue-total').innerHTML =
    `Running all five: <strong>${money(capital + gas)}</strong> committed ` +
    `(${money(capital)} capital + ${money(gas)} gas) and about <strong>${minutes} minutes</strong> of attention a week.`;
}

// ---------------------------------------------------------------------------
// Board table
// ---------------------------------------------------------------------------

const SORT_VALUES = {
  rank: (row) => row.rank,
  name: (row) => row.name.toLowerCase(),
  category: (row) => row.category.toLowerCase(),
  tvl: (row) => row.tvl_usd,
  implied: (row) => row.implied_value_usd,
  farm: (row) => farmCost(row),
};

function visibleRows() {
  const needle = state.search.trim().toLowerCase();
  const filtered = ROWS.filter((row) => {
    if (state.segment !== 'all' && segmentOf(row) !== state.segment) return false;
    if (state.category !== 'all' && row.category !== state.category) return false;
    if (state.chain !== 'all' && !row.chains.includes(state.chain)) return false;
    if (row.tvl_usd < state.minTvl) return false;
    if (needle && !`${row.name} ${row.slug}`.toLowerCase().includes(needle)) return false;
    return true;
  });
  const valueOf = SORT_VALUES[state.sortKey] || SORT_VALUES.rank;
  filtered.sort((a, b) => {
    const va = valueOf(a);
    const vb = valueOf(b);
    if (va < vb) return -state.sortDir;
    if (va > vb) return state.sortDir;
    return a.rank - b.rank;
  });
  return filtered;
}

function renderBoard() {
  const rows = visibleRows();
  $('board-count').textContent =
    `Showing ${rows.length} of ${ROWS.length} ranked protocols. Click a row for its full plan.`;
  $('board-empty').hidden = rows.length > 0;

  document.querySelectorAll('[data-sort]').forEach((button) => {
    const active = button.dataset.sort === state.sortKey;
    button.classList.toggle('sorted', active);
    button.textContent = button.textContent.replace(/ [▲▼]$/, '') +
      (active ? (state.sortDir === 1 ? ' ▲' : ' ▼') : '');
  });

  $('board-body').innerHTML = rows.map((row) => `
    <tr data-slug="${escapeHtml(row.slug)}" class="${row.slug === state.detailSlug ? 'selected' : ''}">
      <td class="cell-rank">${row.rank}</td>
      <td><span class="cell-name">${escapeHtml(row.name)}</span>
        <span class="cell-sub">${escapeHtml(row.chains.slice(0, 3).join(' · '))}${row.chains.length > 3 ? ` +${row.chains.length - 3}` : ''}</span></td>
      <td>${escapeHtml(row.category)}</td>
      <td class="num">${money(row.tvl_usd)}</td>
      <td class="num"><strong>${money(row.implied_value_usd)}</strong></td>
      <td class="num cell-range">${money(row.implied_low_usd)} – ${money(row.implied_high_usd)}</td>
      <td class="num">${money(farmCost(row))}<span class="cell-sub">${row.farm.hold_days}d · ${row.farm.weekly_minutes}m/wk</span></td>
      <td>${signalsFor(row).map(tagHtml).join('')}</td>
    </tr>`).join('');
}

// ---------------------------------------------------------------------------
// Detail panel
// ---------------------------------------------------------------------------

function factorCard(name, value, fraction, note) {
  const width = Math.round(Math.min(Math.max(fraction, 0), 1) * 100);
  return `
    <div class="factor">
      <div class="factor-name">${name}</div>
      <div class="factor-value">${value}</div>
      <div class="factor-bar"><div class="factor-fill" style="width:${width}%"></div></div>
      <div class="factor-note">${note}</div>
    </div>`;
}

function renderDetail() {
  const panel = $('detail-panel');
  const row = ROWS.find((candidate) => candidate.slug === state.detailSlug);
  if (!row) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;

  const model = row.model;
  const span = Math.max(row.implied_high_usd - row.implied_low_usd, 1);
  const marker = ((row.implied_value_usd - row.implied_low_usd) / span) * 100;
  const ageText = row.age_days === null ? 'listing date unknown' : `${row.age_days} days old`;

  $('detail-body').innerHTML = `
    <div class="detail">
      <p class="eyebrow">Rank #${row.rank} · ${escapeHtml(segmentOf(row))} segment</p>
      <h2 class="detail-title" id="detail-title">${escapeHtml(row.name)}</h2>
      <p class="detail-sub">${escapeHtml(row.category)} · ${escapeHtml(row.chains.join(', '))} · ${ageText} · no tradable token yet</p>
      <p style="margin-top:10px">${signalsFor(row).map(tagHtml).join('')}</p>

      <div class="range-band">
        <div class="range-track"><div class="range-marker" style="left:${marker.toFixed(1)}%"></div></div>
        <div class="range-labels">
          <span>p25<br><strong>${money(row.implied_low_usd)}</strong></span>
          <span style="text-align:center">implied value<br><strong>${money(row.implied_value_usd)}</strong></span>
          <span style="text-align:right">p75<br><strong>${money(row.implied_high_usd)}</strong></span>
        </div>
      </div>

      <div class="factor-grid">
        ${factorCard('Category multiple', `${model.category_multiple}x`, model.category_multiple / 2,
          `${model.category_peers} traded peers, shrunk toward the global median; quartiles ${model.multiple_p25}x–${model.multiple_p75}x`)}
        ${factorCard('Growth', `${model.growth_multiplier}x`, (model.growth_multiplier - 0.7) / 0.9,
          `weekly TVL change ${model.growth_pct}%, halved and clamped`)}
        ${factorCard('Maturity', `${model.maturity_multiplier}x`, (model.maturity_multiplier - 0.6) / 0.4,
          ageText + '; full weight at three years')}
        ${factorCard('Breadth', `${model.breadth_multiplier}x`, (model.breadth_multiplier - 1) / 0.2,
          `${row.chains.length} chain${row.chains.length === 1 ? '' : 's'} of distribution`)}
      </div>

      <h3>Farm budget</h3>
      <div class="budget-grid">
        <div class="budget-chip"><div class="chip-name">Capital</div>
          <div class="chip-value">${money(row.farm.capital_usd)}</div>
          <div class="chip-note">working position, recoverable at exit</div></div>
        <div class="budget-chip"><div class="chip-name">Gas</div>
          <div class="chip-value">${money(row.farm.gas_usd)}</div>
          <div class="chip-note">priced on ${escapeHtml(row.chains[0] || 'the home chain')}</div></div>
        <div class="budget-chip"><div class="chip-name">All-in</div>
          <div class="chip-value">${money(farmCost(row))}</div>
          <div class="chip-note">capital plus gas</div></div>
        <div class="budget-chip"><div class="chip-name">Commitment</div>
          <div class="chip-value">${row.farm.hold_days} days</div>
          <div class="chip-note">about ${row.farm.weekly_minutes} minutes a week</div></div>
      </div>

      <h3>The plan, step by step</h3>
      <ol class="steps">
        ${row.farm_steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}
      </ol>
    </div>`;
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

function fillFilterOptions() {
  const categories = [...new Set(ROWS.map((row) => row.category))].sort();
  $('filter-category').innerHTML =
    '<option value="all">All categories</option>' +
    categories.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');

  const chainCounts = new Map();
  for (const row of ROWS) {
    for (const chain of row.chains) chainCounts.set(chain, (chainCounts.get(chain) || 0) + 1);
  }
  const chains = [...chainCounts.entries()]
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name);
  $('filter-chain').innerHTML =
    '<option value="all">All chains</option>' +
    chains.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
}

function syncControls() {
  $('filter-search').value = state.search;
  $('filter-segment').value = state.segment;
  $('filter-category').value = state.category;
  $('filter-chain').value = state.chain;
  $('filter-tvl').value = String(state.minTvl);
}

function renderAll() {
  renderBoard();
  renderDetail();
}

function openDetail(slug) {
  state.detailSlug = slug;
  writeHash();
  renderAll();
  $('detail-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function init() {
  readHash();
  renderHeader();
  renderQueue();
  fillFilterOptions();
  syncControls();
  renderAll();


  $('filter-search').addEventListener('input', (event) => {
    state.search = event.target.value;
    writeHash();
    renderBoard();
  });
  $('filter-segment').addEventListener('change', (event) => {
    state.segment = event.target.value;
    writeHash();
    renderBoard();
  });
  $('filter-category').addEventListener('change', (event) => {
    state.category = event.target.value;
    writeHash();
    renderBoard();
  });
  $('filter-chain').addEventListener('change', (event) => {
    state.chain = event.target.value;
    writeHash();
    renderBoard();
  });
  $('filter-tvl').addEventListener('change', (event) => {
    state.minTvl = Number(event.target.value);
    writeHash();
    renderBoard();
  });
  $('filter-reset').addEventListener('click', () => {
    Object.assign(state, {
      search: '', segment: 'all', category: 'all', chain: 'all',
      minTvl: 0, sortKey: 'rank', sortDir: 1,
    });
    syncControls();
    writeHash();
    renderBoard();
  });

  document.querySelectorAll('[data-sort]').forEach((button) => {
    button.addEventListener('click', () => {
      const key = button.dataset.sort;
      if (state.sortKey === key) state.sortDir = -state.sortDir;
      else {
        state.sortKey = key;
        state.sortDir = key === 'name' || key === 'category' || key === 'rank' ? 1 : -1;
      }
      writeHash();
      renderBoard();
    });
  });

  $('board-body').addEventListener('click', (event) => {
    const tr = event.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.dataset.slug);
  });
  $('queue').addEventListener('click', (event) => {
    const item = event.target.closest('li[data-slug]');
    if (item) openDetail(item.dataset.slug);
  });
  $('detail-close').addEventListener('click', () => {
    state.detailSlug = null;
    writeHash();
    renderAll();
  });

  window.addEventListener('hashchange', () => {
    readHash();
    syncControls();
    renderAll();
  });
}

init();
