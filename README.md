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
npm run data:fetch        # HYGLike subset (for the background sky) -> data/raw/hyglike.csv.gz
npm run data:sky          # -> public/data/sky.json (naked-eye stars beyond 100 pc, ~5k, 200 kB)
npm run data:fetch-constellations  # Stellarium "modern" figures (CC BY-SA 4.0) -> data/raw/
npm run data:constellations        # -> public/data/constellations.json (88 figures, true 3D positions, 24 kB)
npm run data:fetch-planets  # NASA Exoplanet Archive hosts within 110 pc -> data/raw/exoplanets.csv
                            # (data:build then matches them to stars and adds them to stars.json)
# small prototype set instead:
npm run data:fetch && npm run data:build-small   # HYGLike subset, 20 pc
```

## Controls

Drag to orbit, scroll/pinch to zoom, click a star inside the radar to focus it.
`S`/`Home` return to Sol, `E` views the sky from Earth, `P` cycles view presets, `?` lists every shortcut, `H` hides the options, `/` focuses search. `#Sirius` in the URL deep-links a star.

Routing: you have a **current location** (starts at Sol, remembered per browser). Clicking a star focuses
it and plots a route from your location to it. The info panel's **Jump to** (or double-click / `M`) moves you
there instantly, **Route to** plots the route even with auto-plotting off, and **Fly to** flies it; and finishing a fly-through moves you to the destination. Jumps are limited by *Max jump* and may
not pass within a star's gravity well (*Star clearance*, scaled by mass, capped at 45% of a jump). Routes
are computed in a Web Worker. `#route=Sol>Procyon` puts you at Sol looking at Procyon.

Stars with confirmed exoplanets ([NASA Exoplanet Archive](https://exoplanetarchive.ipac.caltech.edu/),
~1,600 planets around ~1,100 hosts) get a teal ring and a ◯ after their label; the info panel lists the planets
(mass, ≥ for RV minimum masses, radius for transiting planets, period, orbit, equilibrium temperature), archive host
names such as `TRAPPIST-1` are searchable, and *Label stars → With planets* labels only host systems and shows rings
across the whole visible sphere rather than just around the radar.

The *background sky* layer (Options → Display) adds the ~4,950 naked-eye stars (V ≤ 6.5) that lie beyond 100 pc,
about half the stars visible from Earth, including Rigel, Betelgeuse, Deneb and most of Orion. They sit at their true
positions (capped at 2,500 pc, where stars with no usable parallax such as μ Sgr also go), are sized by apparent magnitude from the camera, and are not selectable or routable;
the brightest as seen from Sol are labelled in italics. *Bright star names* labels the brightest stars in Earth's
sky (apparent magnitude ≤ 2.6) whether they are inside the map (Sirius, Altair, Fomalhaut…) or beyond it.

*Constellations (3D)* draws the 88 IAU stick figures (Stellarium's modern sky culture) between the stars' true
positions. Zoom right in on Sol and they look as they do in the sky; from anywhere else they fall apart.
**View the sky from Earth** (Options → General, or `E`) does that for you: it applies the *Sky from Earth* preset
(constellations, bright-star names, distant landmarks and the compass points, with the disk, other labels and Sol
itself hidden) and glides the camera to 0.02 pc from Sol. *Hide the focused star* (General) and *Label stars → None*
(Display) are the options that make it work, and can be used from any star.

**Presets** (Options → General) switch the whole view at once: built-ins (Default, Clean, Wide survey, Sky from Earth,
Planet hunting, Campaign) plus your own: type a name and *Save current view as preset* (kept in this browser).
Presets cover every option except the routing rules. `P` / `Shift+P` cycles through them; changing any option by hand
shows *Custom*. Your options, preset and hidden factions are remembered in the browser between visits;
*Reset all options* (General) returns to the defaults.

*Copy link to this view* (General) copies a URL with the options you've changed, the focused star and (if you're
somewhere else) your location as `#route=`, so players open exactly what the GM sees. On itch.io the link points at
the game's embedded frame rather than the itch page. The route panel's *Copy* button copies the route as text.

The faction legend folds away from its heading. Click a faction's swatch to hide or show it on the map, along with its systems'
lore labels and highlights (hidden factions keep their territory, so neighbours don't spread into it), or its name for an alphabetical index of its
systems in a large modal (filterable, with distances from your location); click one to focus it. On phones the legend is a
*Factions* chip under the Options button that opens into a scrolling list.

Clusters inside the map (Hyades, Coma Berenices, Ursa Major moving group) are ringed and labelled; notable
objects beyond 100 pc (Pleiades, nearest neutron star and black hole, Orion Nebula…) are shown as
direction markers at the map edge. Toggle both under Options → Display, where *Label stars → Habitable* also limits name labels to F–K
main-sequence stars (focus, lore and route labels always show).

*Visible stars* (Options → Range) defaults to the full span of the map, so every star stays drawn whichever star you focus
(the catalogue reaches ~141 pc, so that's ~340 pc). Fly-throughs cap it at 100 pc around the ship, which gives the white wall ahead.

Any option can be preset in the query string, e.g. `?visibleRadius=50&radarRadius=15&disk=false`.
`O` toggles all overlays. Options are paged (‹ › or the pips, arrow keys when focused); on phones the open
panel fills the screen with the map kept as a live preview above it (beside it in landscape), lore opens in
a modal, and the info and route panels collapse to a summary line.

## Text and translation

Every user-facing string lives in `src/locale/en.ts` (static HTML uses `data-i18n*` attributes). Use
`t('section.key', { param })` in code; plurals are `{ one, other }` entries keyed by `n`. To add a language,
copy `en.ts` and call `setLocale(code, table)` from `src/i18n.ts` before the app starts.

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

- `name:` renames the system on the map, in search and in routes; `tags:` become coloured chips in the lore panel.
- Labels take the system's faction colour; systems with no faction get a hollow ◇ and an *Unaligned* legend row
  (toggle and index like any faction).
- Lore systems ignore the magnitude filter. Labels go to those within *Label lore within* (30 pc) of the focus,
  ranked by distance ÷ influence (capitals count double) up to *Max lore labels* (30), and declutter like star labels;
  the focused system is always labelled. Both are under Options → Lore.

Bundled setting packs (Alien RPG, BattleTech) are generated by `tools/lore/`; see `tools/lore/README.md` for
how they were matched to real stars, how to rebuild them, and their licences.

- **Bundled:** put `.md` files in `public/lore/` and list them in `public/lore/index.json`
  (`[{ "file": "lore.md", "title": "Example campaign" }]`); they ship with the build and appear in the
  Options → Lore dropdown. The first one is the default. (The current `lore.md` is an example; replace it.)
- **In the browser:** Options → Lore → *Load lore file…*, or drag a `.md` onto the map. It is saved in the
  browser (localStorage) and appears in the dropdown as *Loaded: name*. The dropdown choice is remembered;
  *Clear all lore* switches to None (bundled files included) and forgets the loaded file.
- *Download template* writes a starter file with the 15 systems nearest the focused star.

## Territory (factions)

Add `faction <Name>: <colour>` lines to the lore preamble and `faction:` / `influence:` (default 1) under
any system. Territory is a power diagram (weighted Voronoi): each claimed system reaches
`influence × Reach per influence` (3 pc default); a point belongs to the faction whose site minimises
`distance² − reach²`, and nothing beyond every reach is claimed. Borders are flat and influence counts
quadratically, so small changes (1.3 vs 1.0) already move borders noticeably. Claimed systems always keep
their own faction. Three display styles to compare (Options → Territory): **(i)** tint stars and disks,
**(ii)** slice on the compass disk, **(iii)** translucent 3D borders: each claimed system's sphere and each
rival pair's power plane, clipped per pixel against neighbouring sites so seams are exact at any zoom.
The faction legend can be hidden (Options → Territory).

## Fly-through

Plan a route, then **▶ Fly route** (or `F`; `Esc` stops). Options → Fly-through sets the cruise speed as a
fraction of c, which drives relativistic aberration (stars bunch forward), Doppler shift & beaming
(blue/bright ahead, red/dim behind) and optional warp streaks. The HUD shows β, γ, and travel vs ship time.
Toggles show the route line and label named stars near the ship (both drawn through the same aberration as
the stars). Cluster outlines are hidden while flying.
`?fly` autoplays with a route link (`?fly&flyBeta=0.95#route=Sol>Vega`); `flyAt=<seconds>` starts part-way.
