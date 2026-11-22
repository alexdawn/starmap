# Lore pack tools

Builds the bundled setting packs in `public/lore/` by matching each setting's star systems to real stars in
the map catalogue. Downloads and intermediate files go to `data/lore/` (gitignored).

```sh
python3 -m venv .venv && .venv/bin/pip install -r tools/lore/requirements.txt   # once
npm run data:fetch-full                # AT-HYG (name lookups), plus data:merge + data:build for the map itself

npm run lore:fetch-alien && npm run lore:alien          # -> public/lore/alien.md
npm run lore:fetch-battletech && npm run lore:battletech  # -> public/lore/battletech.md
```

`fetch.sh` / `build.sh` take `alien` or `battletech`; set `PYTHON=` to use another interpreter. The first
build caches every designated AT-HYG star in `data/lore/athyg_ids.pkl` (`cache_athyg.py`).
`stars_index.py` maps real positions to the names the app's `findStar()` resolves, so every generated
heading matches a star on the map.

## How the settings' maps relate to real space

Both printed maps turn out to be **polar plots around Sol/Terra**: a system's angle is its real direction,
its radius roughly its real distance, and the third coordinate is dropped. So a setting position fixes a
real star's direction and distance, and only its height above or below the plane is left free. The
stand-in ("fill") stars rely on this.

| | Alien RPG (2183) | BattleTech |
|---|---|---|
| Angle on map | galactic longitude (median error 1.3°) | right ascension, mirrored (131 of 158 within 5°) |
| Radius | true distance, ~0.96 units/pc | ~1 ly/ly within 30 ly, compressed and loose beyond 60 ly |
| Dropped | galactic latitude | declination |
| Real-star matches | 197 of 296 entries | 160 of 3,186 systems |
| Stand-ins | 95 (Kepler/KOI targets, invented or contradictory catalogue numbers) | 1,185 within 100 pc |

**Stand-in rule.** Each system gets an unused real star at the implied direction and distance, preferring
F/G/K main-sequence stars, never splitting a binary and never reusing a star. These entries are tagged
`approximate`. Real named stars keep their true position even where the printed map puts them somewhere else
(e.g. Epsilon Eridani in Alien, Tau Ceti/New Earth in BattleTech).

Alien details are in the scripts (`alien_fit_linear.py`, `alien_fit_polar.py`). BattleTech details, fit
tables and caveats are in [BATTLETECH_NOTES.md](BATTLETECH_NOTES.md).

## Sources and licences

- **Alien RPG:** a fan-compiled star list transcribing the printed Alien RPG map (original by InHarmsWay,
  updates by Gebohq), from a public Google Doc. The doc states no licence. Alien is a trademark of
  20th Century Studios. Use it at your own table; get permission before distributing it publicly.
- **BattleTech:** MegaMek [mm-data](https://github.com/MegaMek/mm-data) canon systems (CC BY-NC-SA 4.0) and
  Sarna.net text (CC BY-NC-SA 3.0). Fine for a free fan release with attribution; **not** for a paid
  release. BattleTech is a trademark of The Topps Company / Catalyst Game Labs.
