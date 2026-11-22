#!/usr/bin/env bash
# Rebuild a bundled lore pack from data/lore/.  Usage: tools/lore/build.sh alien|battletech
# Needs public/data (npm run data:build), data/merged + data/raw/athyg_40.csv.gz, and tools/lore/fetch.sh first.
set -euo pipefail
cd "$(dirname "$0")/../.."
PY=${PYTHON:-.venv/bin/python}
run() { echo "== $1"; "$PY" -I "tools/lore/$1"; }

[ -f data/lore/athyg_ids.pkl ] || run cache_athyg.py

case "${1:-}" in
  alien)
    run alien_match.py        # designations -> AT-HYG stars
    run alien_fit_linear.py   # 3D -> 2D linear fit vs shuffled baseline
    run alien_fit_polar.py    # angle = galactic longitude, radius = distance
    run alien_fill.py         # stand-in stars for fake / contradictory entries
    run gen_alien_lore.py     # -> public/lore/alien.md
    ;;
  battletech)
    run bt_match.py           # names -> AT-HYG stars
    run bt_fit.py             # projection analysis -> fit_results.json
    run bt_fill.py            # stand-in stars -> bt_systems.csv
    run gen_bt_lore.py        # -> public/lore/battletech.md
    ;;
  *) echo "usage: $0 alien|battletech" >&2; exit 2 ;;
esac
