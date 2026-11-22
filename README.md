# Local Star Map

Elite-radar style 3D map of the solar neighbourhood (Three.js + Vite), built for itch.io.

## Develop

```sh
npm install
npm run dev            # http://localhost:5173
```

## Data

Star data is built offline from [AT-HYG](https://codeberg.org/astronexus/athyg) (CC BY-SA 4.0), merged
with the Gaia Catalogue of Nearby Stars and CNS5 for near volume-completeness to 100 pc (~297k stars,
8.5 MB), into `public/data/stars.bin` + `stars.json` (format v2, see `tools/build_stars.py`).
Merge details, attribution wording and caveats: `tools/MERGE_NOTES.md`.

```sh
npm run data:fetch-full   # full AT-HYG v4.0 (200 MB gz) -> data/raw/
npm run data:merge        # + GCNS & CNS5 from VizieR -> data/merged/merged_100pc.csv.gz
npm run data:build        # -> public/data (100 pc, ~297k stars, 8.5 MB)
npm run data:build-athyg  # AT-HYG only instead (~52k stars, less complete beyond ~25 pc)
# small prototype set instead:
npm run data:fetch && npm run data:build-small   # HYGLike subset, 20 pc
```

## Controls

Drag to orbit, scroll/pinch to zoom, click a star inside the radar to focus it.
`S`/`Home` return to Sol, `H` hides the options, `/` focuses search. `#Sirius` in the URL deep-links a star.

Routing: you have a **current location** (starts at Sol, remembered per browser). Clicking a star focuses
it and plots a route from your location to it; **double-click** (or `M` / *Move here*) moves your location
there, and finishing a fly-through moves you to the destination. Jumps are limited by *Max jump* and may
not pass within a star's gravity well (*Star clearance*, scaled by mass, capped at 45% of a jump). Routes
are computed in a Web Worker. `#route=Sol>Procyon` puts you at Sol looking at Procyon.

Clusters inside the map (Hyades, Coma Berenices, Ursa Major moving group) are ringed and labelled; notable
objects beyond 100 pc (Pleiades, nearest neutron star and black hole, Orion Nebula…) are shown as
direction markers at the map edge. Toggle both under Options → Display.

Any option can be preset in the query string, e.g. `?visibleRadius=100&radarRadius=15&disk=false`.
`O` toggles all overlays.

## itch.io

```sh
npm run build && (cd dist && zip -r ../starmap.zip .)
```

Upload `starmap.zip` as an HTML game ("This file will be played in the browser").

## Lore (TTRPG campaign notes)

Write one Markdown file with a `# Name` section per system (any real star or system name on the map):

```markdown
title: The Outer Reach
tag capital: #ffd166
tag danger: #ef476f

# Alpha Centauri
name: Centauri Reach
tags: capital, shipyard

Any **Markdown**: lists, links, images…
```

- `name:` renames the system on the map, in search and in routes; `tags:` highlights it (first tag's colour).
- Lore systems are always labelled within the *Visible stars* radius and ignore the magnitude filter.
- **Bundled:** put it at `public/lore/lore.md` and it ships with the build (the current file is an example — replace it).
- **In the browser:** Options → Lore → *Load lore file…*, or drag a `.md` onto the map. It is saved in the
  browser (localStorage) and overrides the bundled file until *Clear loaded lore*.
- *Download template* writes a starter file with the 15 systems nearest the focused star.

## Territory (factions)

Add `faction <Name>: <colour>` lines to the lore preamble and `faction:` / `influence:` (default 1) under
any system. Territory is a power diagram (weighted Voronoi): each claimed system reaches
`influence × Reach per influence` (3 pc default); a point belongs to the faction whose site minimises
`distance² − reach²`, and nothing beyond every reach is claimed. Borders are flat and influence counts
quadratically, so small changes (1.3 vs 1.0) already move borders noticeably. Claimed systems always keep
their own faction. Three display styles to compare (Options → Territory): **(i)** tint stars and disks,
**(ii)** slice on the compass disk, **(iii)** translucent 3D borders (marching cubes).

## Fly-through

Plan a route, then **▶ Fly route** (or `F`; `Esc` stops). Options → Fly-through sets the cruise speed as a
fraction of c, which drives relativistic aberration (stars bunch forward), Doppler shift & beaming
(blue/bright ahead, red/dim behind) and optional warp streaks. The HUD shows β, γ, and travel vs ship time.
`?fly` autoplays with a route link (`?fly&flyBeta=0.95#route=Sol>Vega`); `flyAt=<seconds>` starts part-way.
