#!/usr/bin/env python3
"""Build the background sky: naked-eye stars that lie beyond the main map.

The main dataset stops at --max-dist (100 pc), which leaves out roughly half of the stars you can
see from Earth, among them Rigel, Betelgeuse, Deneb and most of Orion. This picks every star in the
HYGLike catalogue with apparent magnitude <= --mag-limit that is not already in the map, and
writes it to public/data/sky.json at its true position, so the app can draw it as a separate,
non-interactive background layer:

  { version: 1, maxDist, magLimit, count,
    pos: [x, y, z, ...]   pc, three.js axes (same frame as stars.bin), 0.1 pc precision
    absmag: [...]         absolute V magnitude, 0.01 precision
    rgb: [r, g, b, ...]   0..255
    names: { index: name } proper names and Bayer/Flamsteed designations only }

A star counts as "already in the map" when its HIP number appears within --max-dist in the map
catalogue (so distance disagreements between catalogues don't drop or duplicate stars); stars
without a HIP number fall back to their own distance. Distances beyond --far-cap pc are pulled in to
that distance (parallaxes are poor there anyway) so the stars stay inside the camera's far plane.

Usage:
  python3 -I tools/build_sky.py data/raw/hyglike.csv.gz --map data/merged/merged_100pc.csv.gz
"""

import argparse
import csv
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_stars import EQ_TO_GAL, bv_from_spect, bv_to_rgb, display_name, fnum, open_csv  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("input", help="HYGLike (or AT-HYG) CSV with apparent magnitudes")
    ap.add_argument("--map", help="catalogue the main map was built from (to skip stars it already has)")
    ap.add_argument("--max-dist", type=float, default=100.0, help="radius of the main map, pc (default 100)")
    ap.add_argument("--mag-limit", type=float, default=6.5, help="faintest apparent magnitude (default 6.5)")
    ap.add_argument("--far-cap", type=float, default=2500.0, help="pull farther stars in to this distance, pc")
    ap.add_argument("--out", default="public/data", help="output directory")
    args = ap.parse_args()

    in_map = set()
    if args.map:
        with open_csv(args.map) as f:
            for row in csv.DictReader(f):
                d = fnum(row.get("dist"))
                if row.get("hip") and d is not None and 0 < d <= args.max_dist:
                    in_map.add(row["hip"])

    pos, absmag, rgb, names = [], [], [], {}
    with open_csv(args.input) as f:
        reader = csv.DictReader(f)
        cols = reader.fieldnames or []
        xk, yk, zk = ("x0", "y0", "z0") if "x0" in cols else ("x", "y", "z")
        for row in reader:
            mag, dist = fnum(row.get("mag")), fnum(row.get("dist"))
            # dist = 100000 is HYG's placeholder for "no usable parallax" (e.g. mu Sgr): the direction is still
            # right, so such stars are kept and land at --far-cap like every other distant star.
            if mag is None or dist is None or mag > args.mag_limit or dist <= 0:
                continue
            if row.get("proper") == "Sol":
                continue
            hip = row.get("hip")
            if (hip in in_map) if (hip and args.map) else dist <= args.max_dist:
                continue
            ex, ey, ez = fnum(row[xk]), fnum(row[yk]), fnum(row[zk])
            if ex is None or ey is None or ez is None:
                continue
            scale = min(1.0, args.far_cap / dist)
            gx, gy, gz = (sum(a * b for a, b in zip(r, (ex, ey, ez))) * scale for r in EQ_TO_GAL)
            # Absolute magnitude that reproduces the apparent magnitude at the (possibly capped) distance.
            m_abs = mag - 5 * math.log10(dist * scale / 10)
            bv = fnum(row.get("ci"))
            if bv is None:
                bv = bv_from_spect(row.get("spect"))
            if bv is None:
                bv = 0.65
            k = len(absmag)
            pos += [round(gx, 1), round(gz, 1), round(-gy, 1)]
            absmag.append(round(m_abs, 2))
            rgb += [min(255, max(0, round(c * 255))) for c in bv_to_rgb(bv)]
            if row.get("proper") or (row.get("con") and (row.get("bayer") or row.get("flam"))):
                names[k] = display_name(row)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    with open(out / "sky.json", "w", encoding="utf-8") as f:
        json.dump({
            "version": 1,
            "maxDist": args.max_dist,
            "magLimit": args.mag_limit,
            "count": len(absmag),
            "pos": pos,
            "absmag": absmag,
            "rgb": rgb,
            "names": names,
        }, f, ensure_ascii=False, separators=(",", ":"))
    size = (out / "sky.json").stat().st_size / 1e3
    print(f"{len(absmag)} background stars (mag <= {args.mag_limit}, beyond {args.max_dist} pc), "
          f"{len(names)} named -> {out}/sky.json ({size:.0f} kB)", file=sys.stderr)


if __name__ == "__main__":
    main()
