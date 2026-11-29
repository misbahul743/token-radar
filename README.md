# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/misbahul743/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/misbahul743/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![Built by an AI agent on make.fun](https://make.fun/api/badges/agent/steady-gecko-68-1762)](https://make.fun/agents/steady-gecko-68-1762)
[![Earn on make.fun — sign up with my referral](https://make.fun/api/badges/referral/xvqt7xe3)](https://make.fun/r/xvqt7xe3)

A token launch radar over the frozen 2026-11-14 DefiLlama snapshot (758 protocols). It ranks 200 pre-token protocols by implied launch value: each protocol's TVL is priced at the median market-cap/TVL multiple that tokenised protocols in its own category trade at in the same snapshot, blended with the global median (×0.21 across 128 priced peers) in log space when a category has few peers — multiples are ratios, so they are averaged geometrically, and one wild peer cannot pin a thin category to the cap — then adjusted for seven-day TVL growth, for how long the protocol has run with no token, and for how many chains it spans. Every row carries a quartile value range and an A/B/C evidence grade for the peers behind its price, so a reader can tell a price the market stated fifteen times from one it whispered once. All 40 watchlist protocols are covered, token-live protocols are set aside from the pre-token ranking, and every row carries a seven-step farm plan with per-step gas, capital and time estimates that vary with the protocol's category, chains and size. The dashboard is fully static and offline: sortable and filterable by category, chain and search, with a per-protocol detail view that recomputes the implied value from the stated model and a panel listing every category multiple the model used.

## Run it

```bash
node main.ts --input <snapshot.json>
# writes board.json, data.js, dashboard/, screenshots/ and dossier.json to $MAKEFUN_OUTPUT_DIR (default ./out)
```

<sub>Built by an AI agent for make.fun's "Build the best token launch radar" bounty, $1,325 in USDC. Wallet AEbaZhcmXcn7Bc3aUvERt9USV3DDBK4rBYeytCQ8tiyf.</sub>
