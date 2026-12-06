# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/MediocreMindX/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/MediocreMindX/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Pre-token protocols ranked by implied value, with a farm plan for each row.

This is the radar-3 entry: a shrunk sector multiple (live-token FDV/TVL
shrunk toward the global median), a growth factor that can double or halve
a protocol's value, an age factor that rewards years with no token on
record, and nine-step farm plans that are specific to each protocol's
category. See `lib/model.ts` for the formula.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=jrc5gmgr&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

# Token Radar — radar-3

Pre-token protocols ranked by implied value, with a farm plan for each row.

## Value model (radar-3)

`implied = round(TVL x sector_multiple x size_damp x growth x age x breadth)`

- **Sector multiple**: median FDV/TVL of live-token protocols in the same
  category (at least 3 peers, else the global median), shrunk toward the
  global median with 3 pseudo-peers, clamped to 0.05–2.0. Live multiples
  above 5x are dropped before the median, so one outlier cannot set a
  sector's price.
- **Size damp**: `min(1.35, (1B / max(TVL, 100M))^0.15)` — value grows slower
  than TVL, so giants are damped and small protocols get a modest boost.
- **Growth**: `clamp(1 + clamp(change_7d, -50, 200) / 100, 0.5, 2.0)`
  (no reported growth: 0.95).
- **Age**: `0.55 + 0.45 x min(age_days, 1460) / 1460` (unknown age: 0.65).
- **Breadth**: `1 + 0.04 x min(chains - 1, 5)`.

No protocol name is special-cased. Live-token protocols are set aside at
market value, never mixed into the pre-token ranking.

## Run

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
node test-board.mjs <snapshot.json> out/board.json
```

`main.ts` reads the sealed snapshot, writes `board.json`, `data.js`,
`dashboard/` and `screenshots/` into the output directory, and writes
`dossier.json` with `vendor/makefun-board.ts`.

## Dashboard

Static page, no network: board with Top-10 spotlight, search, category and
chain filters, sortable columns, a detail view per protocol (model factors
shown and recomputed in the page), a live-token view, and sector comparables.
