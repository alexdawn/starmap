#!/usr/bin/env bash
# Download lore sources into data/lore/.  Usage: tools/lore/fetch.sh alien|battletech
set -euo pipefail
cd "$(dirname "$0")/../.."
PY=${PYTHON:-.venv/bin/python}
mkdir -p data/lore/bt/dl

case "${1:-}" in
  alien)
    # Fan-compiled Alien RPG star list (InHarmsWay / Gebohq), public Google Doc.
    curl -sSL -o data/lore/alien_doc.txt \
      "https://docs.google.com/document/d/10BDGXzp9u2VQQRF8hcRdVzWoCBpdr5K7U5l2Zxt8SBE/export?format=txt"
    ;;
  battletech)
    # MegaMek mm-data (CC BY-NC-SA 4.0): sparse, blobless clone of the planetary data only.
    if [ -d data/lore/bt/dl/mmdata/.git ]; then
      git -C data/lore/bt/dl/mmdata pull --ff-only
    else
      git clone --depth 1 --filter=blob:none --sparse https://github.com/MegaMek/mm-data.git data/lore/bt/dl/mmdata
      git -C data/lore/bt/dl/mmdata sparse-checkout set data/universe/factions data/universe/planetary_systems/canon_systems
    fi
    "$PY" -I tools/lore/bt_parse_mm.py
    # Sarna.net (CC BY-NC-SA) wikitext, 50 pages per request, rate limited (~2 min).
    "$PY" -I tools/lore/bt_fetch_sarna.py
    ;;
  *) echo "usage: $0 alien|battletech" >&2; exit 2 ;;
esac
