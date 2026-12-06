# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/MediocreMindX/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/MediocreMindX/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Pre-token protocols ranked by implied value, with a farm plan for each row.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=jrc5gmgr&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>

# Token Radar — radar-2

Pre-token protocols ranked by implied value, with a farm plan for each row.

## Value model (radar-2)

`implied = round(TVL x sector_median(FDV/TVL) x size_damp x growth x maturity x breadth)`

- **Sector multiple**: median FDV/TVL of live-token protocols in the same
  category (at least 3 peers, else the global median, clamped to 0.05–1.2).
- **Size damp**: `min(1.25, (1B / max(TVL, 100M))^0.12)` — value grows slower
  than TVL, so giants are damped and small protocols get a modest boost.
- **Growth**: `1 + clamp(change_7d, -40, 80) / 100 x 0.8`.
- **Maturity**: `0.7 + 0.3 x min(age_days, 1095) / 1095` (unknown age: 365d).
- **Breadth**: `1 + 0.03 x min(chains - 1, 4)`.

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
