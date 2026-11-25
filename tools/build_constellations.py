#!/usr/bin/env python3
"""Build 3D constellation figures: the familiar stick figures, drawn between the stars' true positions.

Seen from Sol they look as they do in the sky; from anywhere else they come apart, which shows how
arbitrary they are. Figures come from Stellarium's "modern" sky culture (HIP numbers per polyline,
CC BY-SA 4.0). Each vertex is placed where the app draws that star:

  * stars inside the map (HIP found in the --map catalogue within --max-dist) use the map position;
  * the rest use the HYGLike position, pulled in to --far-cap like tools/build_sky.py does.

Output public/data/constellations.json:

  { version: 1, count,
    names: [...]          English IAU names ("Orion", "Ursa Major", ...)
    abbr: [...]           IAU abbreviations ("Ori", "UMa", ...)
    segs: [[x1, y1, z1, x2, y2, z2, ...], ...]   per constellation, pc, three.js axes, 0.1 pc precision }

Usage:
  curl -L -o data/raw/constellations_modern.json \\
    https://raw.githubusercontent.com/Stellarium/stellarium/master/skycultures/modern/index.json
  python3 -I tools/build_constellations.py data/raw/constellations_modern.json \\
    --sky data/raw/hyglike.csv.gz --map data/merged/merged_100pc.csv.gz
"""

import argparse
import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_stars import EQ_TO_GAL, fnum, open_csv  # noqa: E402


def to_three(ex, ey, ez, scale=1.0):
    gx, gy, gz = (sum(a * b for a, b in zip(r, (ex, ey, ez))) * scale for r in EQ_TO_GAL)
    return (gx, gz, -gy)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("figures", help="Stellarium sky culture index.json")
    ap.add_argument("--sky", required=True, help="HYGLike (or AT-HYG) CSV, for stars beyond the map")
    ap.add_argument("--map", help="catalogue the main map was built from (positions for stars inside it)")
    ap.add_argument("--max-dist", type=float, default=100.0, help="radius of the main map, pc (default 100)")
    ap.add_argument("--far-cap", type=float, default=2500.0, help="pull farther stars in to this distance, pc")
    ap.add_argument("--out", default="public/data", help="output directory")
    args = ap.parse_args()

    with open(args.figures, encoding="utf-8") as f:
        culture = json.load(f)
    figures = []
    wanted = set()
    for c in culture["constellations"]:
        abbr = c["id"].split()[-1]
        cn = c.get("common_name", {})
        name = cn.get("native") or cn.get("english") or abbr
        lines = [[h for h in line if isinstance(h, int)] for line in c.get("lines", [])]
        figures.append((name, abbr, lines))
        for line in lines:
            wanted.update(line)

    pos = {}
    if args.map:
        with open_csv(args.map) as f:
            for row in csv.DictReader(f):
                hip = row.get("hip")
                if not hip or not hip.isdigit() or int(hip) not in wanted or int(hip) in pos:
                    continue
                d = fnum(row.get("dist"))
                xyz = [fnum(row.get(k)) for k in ("x0", "y0", "z0")]
                if d is None or not 0 < d <= args.max_dist or None in xyz:
                    continue
                pos[int(hip)] = to_three(*xyz)
    in_map = len(pos)

    with open_csv(args.sky) as f:
        reader = csv.DictReader(f)
        cols = reader.fieldnames or []
        xk, yk, zk = ("x0", "y0", "z0") if "x0" in cols else ("x", "y", "z")
        for row in reader:
            hip = row.get("hip")
            if not hip or not hip.isdigit() or int(hip) not in wanted or int(hip) in pos:
                continue
            d = fnum(row.get("dist"))
            xyz = [fnum(row.get(k)) for k in (xk, yk, zk)]
            # d = 100000 means "no usable parallax" (e.g. mu Sgr); keep it, pulled in to --far-cap like build_sky.
            if d is None or d <= 0 or None in xyz:
                continue
            pos[int(hip)] = to_three(*xyz, scale=min(1.0, args.far_cap / d))

    names, abbrs, segs, missing = [], [], [], set()
    for name, abbr, lines in figures:
        out = []
        for line in lines:
            for a, b in zip(line, line[1:]):
                if a not in pos or b not in pos:
                    missing.update(h for h in (a, b) if h not in pos)
                    continue
                out += [round(v, 1) for v in (*pos[a], *pos[b])]
        if out:
            names.append(name)
            abbrs.append(abbr)
            segs.append(out)

    dest = Path(args.out)
    dest.mkdir(parents=True, exist_ok=True)
    with open(dest / "constellations.json", "w", encoding="utf-8") as f:
        json.dump({"version": 1, "count": len(names), "names": names, "abbr": abbrs, "segs": segs},
                  f, ensure_ascii=False, separators=(",", ":"))
    n = sum(len(s) // 6 for s in segs)
    size = (dest / "constellations.json").stat().st_size / 1e3
    print(f"{len(names)} constellations, {n} segments ({in_map} vertices inside the map), "
          f"{len(missing)} HIP stars not found -> {dest}/constellations.json ({size:.0f} kB)", file=sys.stderr)
    if missing:
        print("missing HIP:", " ".join(map(str, sorted(missing)[:30])), file=sys.stderr)


if __name__ == "__main__":
    main()
