# BattleTech Inner Sphere map vs real 3D star positions

## Verdict

**The map is not made up, but it is not a flattened 3D map either.** It is a polar plot of real directions. For named real stars, the angle on the BattleTech map is the star's right ascension, mirrored: `bearing = -RA`, with Terra at the origin, +x toward RA 0h and +y toward RA 18h. This holds for 131 of 158 name-matched stars to within 5°, and for 116 to within 1° (by chance you would expect about 4 within 5°; binomial p ~ 1e-174). It holds at every radius, out to 400+ ly. Declination is thrown away. The distance from Terra is only loosely tied to the real distance: near Terra (under ~30 ly) it is close to the true distance, but beyond ~60 ly it scatters by a factor of about 1.5 (median BT/real 0.79, only 36% within ±20%) and is compressed (log–log slope 0.61). So directions are real, distances are rough or invented, and systems without a real-star name (95% of the map) were placed freely.

Seen as a linear projection, the collapsed axis points close to the north celestial pole. That makes the map close to an equatorial-plane view looking from celestial south, `(x0, -y0)`. But the distances along the plane are true distances, not `r cos(dec)`, so no single 2x3 matrix fits beyond the first ~30 ly.

## Data and method

- **BattleTech systems:** MegaMek `mm-data` repository, `data/universe/planetary_systems/canon_systems/*.yml` (3,186 canon systems). Each file gives `xcood`/`ycood` in ly with Terra at (0,0), a spectral type, the primary planet's faction events and a description. I left out the 1,238 `connector_systems`, which are fan-made routing points, not canon. Factions are the last faction event at or before 2750, 3025, 3067 and 3151 on the primary planet. Codes are expanded in `factions_legend.csv`.
- **Descriptions:** taken from the MekHQ `desc` field where there is one (766 systems), otherwise from the first prose paragraph of the system's Sarna.net page, fetched in bulk through the MediaWiki API (1,865 systems). 555 systems have no description.
- **Real catalog:** AT-HYG v4.0. Name matching uses the cached designated-star pickle. Proposed fills use `merged_100pc.csv.gz` within 100 pc and `athyg_40.csv.gz` from 100 to 800 pc.
- **Name matching** (`bt_match.py`):
  - **exact-name:** the BT system name, or a name in brackets after it, is an IAU/traditional proper name or a Bayer/Flamsteed name. 158 systems, including Terra = Sol.
  - **sarna-stated:** the source says which real star is meant. That covers Rigil Kentarus = Alpha Centauri (Sarna notes) and New Earth = Tau Ceti IV (MekHQ/Sarna). 2 systems.
  - **fuzzy-name:** BT spelling variants I checked by hand (Albalii, Beten Kaitos, Celano, Mesartim, Sterope, Zebeneschamali, Wazan, Arkab, Capolla→Capella). 9 systems, left out of the fit.
  - **Rejected name:** BT Antares, because Sarna says it is "not the real life star Antares, but a smaller, nearby star named after it". It was given a proposed fill instead.
  - I searched the Sarna notes for other real-star statements (`sarna_real_mentions.txt`). There are almost none beyond these.
  - Alphard (MH) reuses Alphard's name 500 ly away, so it was left out of the fit.
- **Fits** (`bt_fit.py`): I used 158 points (exact-name + sarna-stated, without Terra). Fits were done separately on BT-radius subsets:
  - least-squares linear 2x3 map from equatorial (x0, y0, z0) in pc to BT (x, y) in ly, with leave-one-out RMS;
  - orthographic projection with a single scale (Procrustes, reflection allowed);
  - fixed projections onto the equatorial, galactic and ecliptic planes, at 1 ly per ly with the best in-plane rotation;
  - a random baseline: refit 1,000 times with the real positions shuffled among the matched systems.

## Fit results

| BT radius | n | linear 2x3 RMS (LOO) | shuffled median | ortho+scale RMS, scale (ly/ly) | equatorial plane / galactic plane RMS, fixed |
|---|---|---|---|---|---|
| ≤ 30 ly | 11 | 9.5 (14.6) ly | 15.8 (p=0.003) | 9.6, 0.88 | 10.7 / 21.1 |
| ≤ 60 ly | 31 | 20.2 (31.9) | 38.9 (p=0.001) | 28.0, 0.38 | 33.1 / 73.5 |
| ≤ 100 ly | 68 | 41.0 (51.5) | 64.4 | 46.2, 0.35 | 94.8 / 115.9 |
| ≤ 200 ly | 119 | 67.0 (73.9) | 102.3 | 74.8, 0.37 | 137 / 170 |
| all | 158 | 149 (161) | 197 | 153, 0.53 | 180 / 225 |

(For scale, the RMS BT radius of the ≤ 30 ly set is 18.3 ly, and of the ≤ 60 ly set 40.8 ly.)

- **Within ~30 ly a projection fits reasonably.** The equatorial plane at 1 ly/ly gives 10.7 ly RMS, against ~16 for shuffled pairings. The best linear fit has singular values of 1.02 and 0.83 ly/ly, about the same as 1 ly per ly, which is 3.26 ly per pc. Its collapsed axis is at RA 4°, Dec +74° (galactic l 121°, b 12°), so near the celestial pole and well away from the galactic pole.
- **Beyond that it breaks down.** RMS grows roughly in step with radius, and leave-one-out RMS is ~50–80% of the radius. The fitted scale shrinks to ~0.35–0.6 ly/ly because the distances scatter (regression dilution).
  - Best fit within 60 ly: `BT ≈ [[2.08, -0.11, -0.03], [-0.02, -1.81, 0.13]] · (x0, y0, z0)` in ly per pc. That is about 0.6 × (x0, -y0) with z0 ignored, which is the same structure as the polar finding.
  - Dropping the worst points one at a time takes the ≤60 ly RMS below 10 ly only after removing 9 of 31: Errai, Nashira, Eps Indi, Acamar, Tau Ceti, Eps Eridani, Wasat, Talitha, Mizar.
- **The galactic plane is clearly the wrong frame.** It is about twice as bad as the equatorial plane at every radius.

### Polar (RA-bearing) model

| BT radius | n | bearing within 2° | within 5° | BT r / real r (median; MAD of ln) |
|---|---|---|---|---|
| 0–30 | 11 | 45% | 64% | 0.96 (0.11) |
| 30–60 | 20 | 85% | 85% | 0.85 (0.21) |
| 60–100 | 37 | 92% | 97% | 0.73 (0.26) |
| 100–200 | 51 | 80% | 82% | 0.84 (0.39) |
| 200–400 | 32 | 78% | 78% | 0.86 (0.39) |
| > 400 | 7 | 57% | 57% | 1.21 |

**Bearing outliers:**
- New Earth/Tau Ceti is 168° off: it is mirrored through Terra. Others are Eps Indi (57°), Castor (44°) and Pollux (37°).
- Far outliers (Solaris, Algenib, Spica, Beta Mensae, Alhena, Arcturus, Porrima, Regulus) are most likely names reused for unrelated systems. The CSV notes flag them when they are off by more than 30°.
- **Distance outliers:**
  - Caph is at BT 12.9 ly but really 55 ly.
  - Atria is at BT 54 ly but really 391 ly.
  - Eps Eridani is at BT 28 ly but really 10.5 ly.
  - Vega is at BT 107 ly but really 25 ly.
  - Arcturus is at BT 191 ly but really 37 ly.

## Proposed fills (`bt_fill.py`)

- **Placement model:** for each unmatched system, RA = −(BT bearing) and distance = BT radius (distance preserved); declination is free.
- **Cost** is the offset in ly from that locus: `sqrt((r − r_bt)² + (r·cos(dec)·ΔRA)²)`. It is multiplied by 1.15 when the spectral letter differs from MekHQ's type for the system, and by 1.15 when the catalog type has no luminosity class.
- **Candidate stars:** F/G/K types with luminosity class V or IV-V, plus class-less F/G/K types, which mostly come from HD types beyond 100 pc.
- **Exclusions:**
  - The 9 systems in the map's own lore file (Sol, Alpha Cen, Barnard's, Sirius, Ran, Vega, Procyon, 61 Cyg, Luyten 726-8).
  - Every name-matched star, and its companions (same Gliese number, an "X B" proper name, or within 0.05 pc).
- **Assignment** is greedy from the nearest system outward, with no star reused and binaries never split. BT systems inside 326 ly may only use stars within 100 pc.
- **Results:** 3,017 fills, 1,185 of them in the 100 pc catalog. Median offset is 2.8 ly within 60 ly, 1.8 ly from 60–326 ly, 2.0 ly from 326–1000 ly and 6.0 ly beyond 1000 ly. 1,789 fills use a class-less catalog type, which the notes column flags.
- Examples near Terra: New Home → 82 Eri (G8V), Dieron → Delta Pavonis, Asta → Chi Dra, Thorin → 61 Vir, Lipton → Beta Com, Northwind → Gl 909A, Outreach → Gl 216B.

## Caveats

1. **Matching by name is biased.** Only famous, mostly bright and distant stars carry their own names. The ~30 matches within 60 ly are a small sample, and some "exact" matches will be coincidences with newer IAU names. Solaris is an example: it is an IAU exoplanet-host name, not a BT reference.
2. **BT distances may come from pre-Hipparcos catalog values** of the 1980s. That could explain some of the radius scatter (Caph, Atria, Vega). I did not check this against an old catalog.
3. **Proposed fills are only suggestions.** Declination is not constrained, so many stars could fit each system equally well. Offsets are against a loose model, and the radius uncertainty (±40% beyond 60 ly) is much larger than the offsets. Fills beyond 100 pc rely on AT-HYG Tycho/HD types and distances, which are less reliable.
4. **MekHQ data is community-curated.** Coordinates follow the current canon (IlKhan's Eyes Only and similar sources). Faction-per-date values are MekHQ's reading of the sourcebooks, taken at the primary planet. `UND`/`ABN`/`NONE` mean undiscovered, abandoned or unowned.

## Sources and licences

- **MegaMek Data** (github.com/MegaMek/mm-data): CC BY-NC-SA 4.0. Planetary data now lives here rather than in mekhq; MekHQ's code is GPL. The data says it is "MegaMek Data (C) 2025 by The MegaMek Team". BattleTech is a trademark of The Topps Company. Downloaded to `data/lore/bt/dl/mmdata/` (sparse clone).
- **Sarna.net (BattleTechWiki):** CC BY-NC-SA. Wikitext fetched through the MediaWiki API into `data/lore/bt/dl/sarna/sarna_wikitext.json`.
- **AT-HYG v4.0 (astronexus):** CC BY-SA 4.0. Merged 100 pc catalog as described in the project README.
- **Effect on reuse:** because of the NonCommercial clause, the BT-derived columns (names, coordinates, factions, descriptions) cannot go into a commercial itch.io release without permission. That includes paid releases, and arguably donation-ware. They are fine for a free fan or TTRPG layer with attribution under ShareAlike.

## Files

- `data/lore/bt/bt_systems.csv`: one row per canon system (3,186).
- `data/lore/bt/factions_legend.csv`: faction codes.
- `data/lore/bt/fit_results.json`: all fit numbers and per-point residuals (`bt_fit.py` also prints a summary).
- Scripts (in `tools/lore/`): `bt_parse_mm.py` → `bt_fetch_sarna.py` (both run by `fetch.sh battletech`) → `bt_match.py` → `bt_fit.py` → `bt_fill.py` → `gen_bt_lore.py` (run by `build.sh battletech`). Intermediates are written to `data/lore/bt/`.
