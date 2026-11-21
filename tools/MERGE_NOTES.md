# Volume-complete 100 pc catalogue: AT-HYG + CNS5 + GCNS

Script: `tools/merge_catalogs.py` (Python stdlib only; numpy/astropy are not installed).
Experiment outputs go under `data/merged/` (raw downloads under `data/raw/gcns/`, `data/raw/cns5/`).
`public/data` is untouched.

## Reproduce

```sh
python3 -I tools/merge_catalogs.py            # downloads/caches VizieR TSVs, writes data/merged/merged_100pc.csv.gz (~25 s)
python3 -I tools/build_stars.py data/merged/merged_100pc.csv.gz --max-dist 100 --out data/merged/out
python3 -I tools/build_stars.py data/merged/merged_100pc.csv.gz --max-dist 50  --out data/merged/out_50pc   # smaller option
python3 -I tools/build_stars.py data/raw/athyg_40.csv.gz        --max-dist 100 --out data/merged/out_before # baseline
```

Options: `--gcns-prob 0.9` (the default), `--max-dist 100`, `--athyg PATH`, `--out PATH`.

## Catalogues chosen

| Catalogue | VizieR table | Rows | Role |
|---|---|---|---|
| AT-HYG v4.0 | (codeberg astronexus/athyg) | 51,980 within 100 pc | Base. Its rows are kept verbatim and always take priority. |
| CNS5 (Golovin+ 2023) | `J/A+A/670/A19/cns5` | 5,909 within 25 pc | Curated nearby sample: brown dwarfs (also 524 with no Gaia data), GJ numbers |
| GCNS (Gaia Collab., Smart+ 2021) | `J/A+A/649/A6/table1c` | 331,312 with parallax > 8 mas | Volume completeness out to 100 pc |

Download: `https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=<table>&-out.max=unlimited&-out=<cols>`.
The script tries vizier.cds.unistra.fr first, but on 2026-11-21 it returned **HTTP 404** for all asu-tsv
requests, and the cdsarc FTP ReadMe URLs returned 404 too. The CfA mirror worked. The IUCAA mirror is the third fallback.

GCNS columns used: GaiaEDR3, RA_ICRS, DE_ICRS, Plx, pmRA, pmDE, Gmag, BPmag, RFBP, RPmag, RUWE,
GCNSprob, WDprob, Dist50. **Dist16/50/84 are in kpc.**
CNS5 columns used: GJ, Comp, GaiaDR3, HIP, RAJ2000, DEJ2000, Epoch, plx, pmRA/DE, Gmag/Gmagr/GHIPmag,
BPmag, RPmag, (G-RP)r, Jmag, W1mag.

## Cross-match (in priority order)

1. Gaia source_id (EDR3 = DR3) against the AT-HYG `gaia` column, using every AT-HYG row and not only those within 100 pc.
   This removed 2,496 CNS5 rows and 51,358 GCNS rows.
2. CNS5 rows without a Gaia id: HIP match (138), then GJ number plus component (15).
3. Position, distance and magnitude fallback against AT-HYG stars within 125 pc whose own Gaia id is absent from GCNS/CNS5
   (no id, or an old or different id). Radius = 2" + pm × (26 yr), capped at 300". Distance must agree within 25% + 1 pc
   and V within 2 mag. This removed 69 CNS5 rows and 194 GCNS rows.
4. CNS5 runs before GCNS, so stars in both get the CNS5 GJ number (2,647 GCNS rows skipped as already added from CNS5).
5. GCNS reliability: the script keeps only `GCNSprob >= 0.9`, which drops 11,002 rows (3.3%; table1c already requires
   > 0.38). It also drops 314 rows with no G and 23,546 rows with Dist50 > 100 pc.

The result adds 3,188 CNS5 objects and 242,251 GCNS objects.

## Photometry for added stars

- G−V = −0.02704 + 0.01424c − 0.2156c² + 0.01426c³, where c = BP−RP (Gaia DR3 documentation §5.5.1, Table 5.9;
  Riello+ 2021). The relation is valid for −0.5 < c < 2.75. The script extrapolates it to 5 for late M dwarfs, where it
  matches Mamajek's M_V−M_G to about 0.2 mag.
- B−V is interpolated from BP−RP along the dwarf sequence (Pecaut & Mamajek 2013, updated table). This is approximate
  and only used for display colour.
- BP is distrusted when the BP flux S/N is below 10, which is common for faint red objects. In that case BP−RP comes
  from G−RP (19,797 stars), or from absolute G along the main sequence (3,757). White-dwarf candidates
  (WDprob ≥ 0.5) without a colour get BP−RP = 0.3, and WD B−V ≈ 0.8(BP−RP) − 0.1.
- CNS5 objects with no G (524 L/T/Y dwarfs) get V ≈ J + 9, or W1 + 12, and B−V = 2.2. These values are very rough,
  but the objects are invisible anyway (M_V ≈ 20–33).
- Extra columns: `src` (athyg/CNS5/GCNS), `wd` (16,018 WD candidates), `bd` (1,623 likely brown or late-M dwarfs:
  M_G ≥ 16.5, or no Gaia data). `spect` is left empty for added stars, so no spectral types are invented.
  build_stars.py ignores these columns. The app could use them to give WDs and brown dwarfs their own look.

## Results (counts and density within radius)

| ≤ pc | before | stars/pc³ | after | stars/pc³ |
|---|---|---|---|---|
| 5 | 59 | 0.113 | 69 | 0.132 |
| 10 | 306 | 0.073 | 412 | 0.098 |
| 20 | 1,783 | 0.053 | 3,143 | 0.094 |
| 30 | 4,061 | 0.036 | 9,676 | 0.086 |
| 50 | 11,060 | 0.021 | 41,133 | 0.079 |
| 75 | 26,815 | 0.015 | 130,379 | 0.074 |
| 100 | 51,980 | 0.012 | 297,419 | 0.071 |

The remaining slow decline is real Gaia incompleteness for the faintest late-M, L and T dwarfs and WDs (G > 20.7),
plus the 0.9 probability cut.

**Jump graph (2.5 pc max jump):** before the merge, Sol's connected component held 1,196 stars and reached 28.9 pc.
After the merge it holds 285,184 of 297,419 stars and reaches 100 pc. Median nearest-neighbour distance at 75–100 pc
fell from 2.46 pc to 1.28 pc.

## Output sizes (build_stars.py, unchanged)

| build | stars | systems | stars.bin | stars.json | total | gzip -9 total |
|---|---|---|---|---|---|---|
| before, 100 pc | 51,980 | 50,740 | 1.66 MB | 2.20 MB | 3.9 MB | 1.8 MB |
| **merged, 100 pc** | 297,419 | 291,774 | 9.52 MB | 20.42 MB | **29.9 MB** | 13.0 MB |
| merged, 50 pc | 41,133 | 38,843 | 1.32 MB | 2.48 MB | 3.8 MB | 1.7 MB |

**The merged 100 pc build is over the ~15 MB budget.** Options:
1. **50 pc limit:** about the same size as today's build, but complete and fully connected.
2. **Slim stars.json (needs app changes):** 7.5 MB of it is `"Gaia DR3 …"` names and 11.6 MB is singleton
   `systems` entries. Options are to give names only to named stars (empty string, or a separate sparse
   `{index: name}` map), drop single-star systems (the system index is already in stars.bin), and send Gaia ids
   only if needed, as a separate lazy file. This should bring the JSON under ~2 MB.
3. **Quantise stars.bin:** for example int16 positions (100 pc / 32767 ≈ 3 mpc), uint8 RGB and an int16 absmag
   would make it 12 B/star = 3.6 MB.
4. A magnitude cut is **not** recommended, because the faint red dwarfs are exactly the jump nodes that were missing.
   A distance-dependent cut, such as keeping all stars ≤ 50 pc and only M_V < 12 beyond that, is possible but brings
   the sparseness back.
5. Load in tiers: ≤ 50 pc first, then the 50–100 pc shell lazily.

## Licensing / attribution

- **AT-HYG v4.0**: CC BY-SA 4.0, David Nash / astronexus (https://codeberg.org/astronexus/athyg). Because it is
  share-alike, the merged dataset must also be released under CC BY-SA 4.0.
- **GCNS / Gaia**: Gaia Collaboration, Smart R. L. et al. 2021, A&A 649, A6 (doi:10.1051/0004-6361/202039498). Gaia
  data are ESA/Gaia/DPAC, CC BY-SA 3.0 IGO. Required acknowledgement: *"This work has made use of data from the
  European Space Agency (ESA) mission Gaia (https://www.cosmos.esa.int/gaia), processed by the Gaia Data Processing
  and Analysis Consortium (DPAC, https://www.cosmos.esa.int/web/gaia/dpac/consortium). Funding for the DPAC has been
  provided by national institutions, in particular the institutions participating in the Gaia Multilateral Agreement."*
- **CNS5**: Golovin A. et al. 2023, A&A 670, A19 (doi:10.1051/0004-6361/202244250). It contains Gaia EDR3 data, so the
  Gaia acknowledgement above also applies.
- **VizieR/CDS**: *"This research has made use of the VizieR catalogue access tool, CDS, Strasbourg, France
  (doi:10.26093/cds/vizier)."* The VizieR licence terms are at https://cds.unistra.fr/vizier-org/licences_vizier.html.
  CDS states that VizieR data are open with attribution; confirm the exact licence there before release.

## Caveats

- AT-HYG distances for matched stars are kept, even where GCNS has a newer Bayesian distance.
- About 13 near-coincident AT-HYG/added pairs were found (< 0.01 pc, ΔV < 1). Most are genuine near-equal binaries
  with separate Gaia ids. One or two may be duplicates of AT-HYG stars with old Gliese positions and no Gaia id
  (e.g. GJ 1126B).
- CNS5 assigns 5-digit GJ numbers (10000+) to new objects. build_stars.py labels these "Gl 12169" instead of
  "GJ 12169", because its GJ-prefix rule only covers 4-digit numbers. 516 CNS5 objects have no Gaia id and are
  named only by GJ number.
- Unresolved binaries in Gaia appear as one source, and GCNS misses most stars brighter than G ≈ 3. AT-HYG covers
  those stars.
- The colour and G→V transforms assume dwarf colours. That is fine for a 100 pc sample, which is >95% dwarfs and WDs.
- The `bd` flag is heuristic. GCNS has no spectral types.
