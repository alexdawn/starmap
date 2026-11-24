#!/usr/bin/env python3
"""Build the star map dataset from an AT-HYG (or HYGLike) CSV.

Reads either the full AT-HYG schema (x0/y0/z0) or the HYGLike subset schema
(x/y/z) -- including the merged catalogue from tools/merge_catalogs.py -- keeps
stars within --max-dist parsecs of Sol, rotates the equatorial Cartesian
coordinates into galactic coordinates, groups close stars into systems, and
writes (format v2):

  public/data/stars.bin   little-endian, sections padded to 8 bytes:
                            header   "STR2", u32 count, u32 nNamed, u32 version (=2)
                            f32[3n]  x, y, z (pc, three.js axes)
                            i16[n]   absolute V magnitude x 100
                            u8[3n]   r, g, b
                            u8[n]    kind: 0 star, 1 white dwarf, 2 brown dwarf
                            u64[n - nNamed]  Gaia DR3 source_id of the unnamed stars
  public/data/stars.json  { version, count, nNamed, maxDist, names[nNamed], spect[nNamed],
                            systems: [[name|null, primary, [members]], ...],  (multi-star only)
                            planets?: [[star, host, [planet, ...]], ...] }   (see --planets)

With --planets (default data/raw/exoplanets.csv when present, from `npm run data:fetch-planets`),
confirmed exoplanets from the NASA Exoplanet Archive (pscomppars) are matched to their host stars by
Gaia DR3 id, then HIP, then HD, then position (within 60" and 25% in distance). Each planet is
[letter, mass_earth|null, mass_is_minimum, radius_earth|null, period_days|null, a_au|null,
 eq_temp_k|null, discovery_method, year]; the radius is kept only for transiting planets (the
archive fills others from a mass-radius relation).

Stars are ordered Sol, then named stars, then stars whose only designation is a
Gaia DR3 id (their names are rebuilt in the app from the u64 section), each
group by distance. Single stars are their own system and are not listed.

Three.js axes (Y up) from galactic axes:
  three.x =  gal.x  (towards the galactic centre, l = 0)
  three.y =  gal.z  (towards the north galactic pole)
  three.z = -gal.y  (so l = 90, the direction of rotation, is -Z)

Usage:
  python3 tools/build_stars.py data/raw/hyglike.csv.gz --max-dist 20
"""

import argparse
import csv
import gzip
import json
import math
import re
import struct
import sys
from pathlib import Path

# ICRS (equatorial J2000) -> galactic rotation matrix.
EQ_TO_GAL = (
    (-0.0548755604, -0.8734370902, -0.4838350155),
    (0.4941094279, -0.4448296300, 0.7469822445),
    (-0.8676661490, -0.1980763734, 0.4559837762),
)

GREEK = {
    "Alp": "α", "Bet": "β", "Gam": "γ", "Del": "δ", "Eps": "ε", "Zet": "ζ",
    "Eta": "η", "The": "θ", "Iot": "ι", "Kap": "κ", "Lam": "λ", "Mu": "μ",
    "Nu": "ν", "Xi": "ξ", "Omi": "ο", "Pi": "π", "Rho": "ρ", "Sig": "σ",
    "Tau": "τ", "Ups": "υ", "Phi": "φ", "Chi": "χ", "Psi": "ψ", "Ome": "ω",
}
SUPERSCRIPT = str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")

# Well-known system names, keyed by Gliese base number (letters stripped).
SYSTEM_NAMES = {
    "559": "Alpha Centauri",
    "820": "61 Cygni",
    "65": "Luyten 726-8",
    "244": "Sirius",
    "280": "Procyon",
    "725": "Struve 2398",
    "15": "Groombridge 34",
    "866": "EZ Aquarii",
}

# B-V at the start of each spectral class (next class gives the end).
SPECT_BV = [("O", -0.33), ("B", -0.30), ("A", -0.02), ("F", 0.30),
            ("G", 0.58), ("K", 0.81), ("M", 1.40), ("L", 2.0), ("T", 2.2)]

SYSTEM_RADIUS = 0.1  # pc; stars closer than this share a label


def fnum(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def bv_from_spect(spect):
    if not spect:
        return None
    s = spect.strip()
    m = re.search(r"([OBAFGKMLT])(\d(?:\.\d)?)?", s)
    if s.startswith(("D", "wd")):
        return 0.0  # white dwarf
    if not m:
        return None
    cls, sub = m.group(1), float(m.group(2) or 5)
    keys = [k for k, _ in SPECT_BV]
    i = keys.index(cls)
    lo = SPECT_BV[i][1]
    hi = SPECT_BV[i + 1][1] if i + 1 < len(SPECT_BV) else lo + 0.2
    return lo + (hi - lo) * sub / 10.0


def bv_to_rgb(bv):
    """B-V -> temperature (Ballesteros 2012) -> approximate blackbody RGB."""
    bv = max(-0.4, min(2.2, bv))
    t = 4600.0 * (1.0 / (0.92 * bv + 1.7) + 1.0 / (0.92 * bv + 0.62))
    t100 = t / 100.0
    if t100 <= 66:
        r = 255.0
        g = 99.4708025861 * math.log(t100) - 161.1195681661
        b = 0.0 if t100 <= 19 else 138.5177312231 * math.log(t100 - 10) - 305.0447927307
    else:
        r = 329.698727446 * (t100 - 60) ** -0.1332047592
        g = 288.1221695283 * (t100 - 60) ** -0.0755148492
        b = 255.0
    rgb = [max(0.0, min(255.0, c)) / 255.0 for c in (r, g, b)]
    m = max(rgb)
    rgb = [c / m for c in rgb]
    # Soften saturation a touch so stars read as stars, not LEDs.
    return [0.8 * c + 0.2 for c in rgb]


def display_name(row):
    if row.get("proper"):
        return row["proper"]
    bayer, flam, con = row.get("bayer"), row.get("flam"), row.get("con")
    if bayer and con:
        parts = bayer.split("-")
        greek = GREEK.get(parts[0], parts[0])
        if len(parts) > 1:
            greek += parts[1].translate(SUPERSCRIPT)
        return f"{greek} {con}"
    if flam and con:
        return f"{flam} {con}"
    if row.get("gl"):
        gl = row["gl"].strip()
        # Gliese's own numbers run to ~915; GJ (Gliese-Jahreiss) numbers start at 1000.
        m = re.match(r"(\d+)", gl)
        prefix = "GJ" if m and int(m.group(1)) >= 1000 else "Gl"
        return f"{prefix} {gl}"
    for key, label in (("hip", "HIP"), ("hd", "HD"), ("tyc", "TYC"), ("gaia", "Gaia DR3")):
        if row.get(key):
            return f"{label} {row[key]}"
    return f"#{row.get('id', '?')}"


def gl_base(gl):
    m = re.match(r"\s*(\d+(?:\.\d+)?)", gl or "")
    return m.group(1) if m else None


def open_csv(path):
    p = Path(path)
    if p.suffix == ".gz":
        return gzip.open(p, "rt", encoding="utf-8", newline="")
    return open(p, "r", encoding="utf-8", newline="")


def find(parent, i):
    while parent[i] != i:
        parent[i] = parent[parent[i]]
        i = parent[i]
    return i


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("input", help="AT-HYG or HYGLike CSV (optionally .gz)")
    ap.add_argument("--max-dist", type=float, default=100.0, help="parsecs from Sol (default 100)")
    ap.add_argument("--out", default="public/data", help="output directory")
    ap.add_argument("--planets", default="data/raw/exoplanets.csv",
                    help="NASA Exoplanet Archive pscomppars CSV (skipped if missing; '' to disable)")
    args = ap.parse_args()

    stars = []
    with open_csv(args.input) as f:
        reader = csv.DictReader(f)
        cols = reader.fieldnames or []
        xk, yk, zk = ("x0", "y0", "z0") if "x0" in cols else ("x", "y", "z")
        for row in reader:
            dist = fnum(row.get("dist"))
            if dist is None or dist <= 0 or dist > args.max_dist or dist >= 100000:
                continue
            ex, ey, ez = fnum(row[xk]), fnum(row[yk]), fnum(row[zk])
            absmag = fnum(row.get("absmag"))
            if ex is None or ey is None or ez is None or absmag is None:
                continue
            gx = sum(a * b for a, b in zip(EQ_TO_GAL[0], (ex, ey, ez)))
            gy = sum(a * b for a, b in zip(EQ_TO_GAL[1], (ex, ey, ez)))
            gz = sum(a * b for a, b in zip(EQ_TO_GAL[2], (ex, ey, ez)))
            bv = fnum(row.get("ci"))
            if bv is None:
                bv = bv_from_spect(row.get("spect"))
            if bv is None:
                bv = 1.4 if absmag > 9 else 0.65  # faint unknowns are most likely red dwarfs
            name = display_name(row)
            spect = (row.get("spect") or "").strip()
            gaia = row.get("gaia") or ""
            if row.get("wd") == "1" or spect.startswith(("D", "wd")):
                kind = 1
            elif row.get("bd") == "1" or spect[:1] in ("L", "T", "Y"):
                kind = 2
            else:
                kind = 0
            stars.append({
                "pos": (gx, gz, -gy),
                "absmag": absmag,
                "rgb": bv_to_rgb(bv),
                "name": name,
                # Only a Gaia id to go on: store the number, the app rebuilds "Gaia DR3 <id>".
                "gaia": int(gaia) if name.startswith("Gaia DR3") and gaia.isdigit() else None,
                "spect": spect,
                "kind": kind,
                "gl": gl_base(row.get("gl")),
                "proper": bool(row.get("proper")),
                # Identifiers and direction for matching exoplanet hosts.
                "ids": (gaia, row.get("hip") or "", row.get("hd") or ""),
                "eq": (ex / dist, ey / dist, ez / dist),
                "dist": dist,
            })

    # Make Sol index 0 so the app can rely on it.
    stars.sort(key=lambda s: (s["name"] != "Sol", s["gaia"] is not None,
                              s["pos"][0] ** 2 + s["pos"][1] ** 2 + s["pos"][2] ** 2))
    n = len(stars)
    n_named = sum(1 for s in stars if s["gaia"] is None)

    # Group stars within SYSTEM_RADIUS using a spatial hash + union-find.
    parent = list(range(n))
    cell = {}
    for i, s in enumerate(stars):
        key = tuple(int(math.floor(c / SYSTEM_RADIUS)) for c in s["pos"])
        cell.setdefault(key, []).append(i)
    r2 = SYSTEM_RADIUS ** 2
    for (cx, cy, cz), members in cell.items():
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    other = cell.get((cx + dx, cy + dy, cz + dz))
                    if not other:
                        continue
                    for i in members:
                        pi = stars[i]["pos"]
                        for j in other:
                            if j <= i:
                                continue
                            pj = stars[j]["pos"]
                            if (pi[0] - pj[0]) ** 2 + (pi[1] - pj[1]) ** 2 + (pi[2] - pj[2]) ** 2 < r2:
                                a, b = find(parent, i), find(parent, j)
                                if a != b:
                                    parent[b] = a

    groups = {}
    for i in range(n):
        groups.setdefault(find(parent, i), []).append(i)
    systems = []  # multi-star systems only: [name or None (= primary's name), primary, members]
    for members in sorted(groups.values(), key=lambda m: min(m)):
        if len(members) < 2:
            continue
        members.sort()
        primary = min(members, key=lambda i: stars[i]["absmag"])  # brightest
        name = stars[primary]["name"]
        # "GJ 1245A" -> "GJ 1245" when it names the whole system.
        name = re.sub(r"^((?:Gl|GJ) [\d.]+)\s?[A-D]$", r"\1", name)
        for i in members:
            if stars[i]["gl"] in SYSTEM_NAMES:
                name = SYSTEM_NAMES[stars[i]["gl"]]
                break
        systems.append([None if name == stars[primary]["name"] else name, primary, members])

    planets = match_planets(stars, args.planets) if args.planets and Path(args.planets).exists() else None

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    def pad(f, align=8):
        f.write(b"\0" * (-f.tell() % align))

    with open(out / "stars.bin", "wb") as f:
        f.write(b"STR2" + struct.pack("<III", n, n_named, 2))
        f.write(b"".join(struct.pack("<3f", *s["pos"]) for s in stars))
        pad(f)
        f.write(b"".join(struct.pack("<h", max(-32768, min(32767, round(s["absmag"] * 100)))) for s in stars))
        pad(f)
        f.write(bytes(min(255, max(0, round(c * 255))) for s in stars for c in s["rgb"]))
        f.write(bytes(s["kind"] for s in stars))
        pad(f)
        f.write(b"".join(struct.pack("<Q", s["gaia"]) for s in stars[n_named:]))
    with open(out / "stars.json", "w", encoding="utf-8") as f:
        json.dump({
            "version": 2,
            "count": n,
            "nNamed": n_named,
            "maxDist": args.max_dist,
            "names": [s["name"] for s in stars[:n_named]],
            "spect": [s["spect"] for s in stars[:n_named]],
            "systems": systems,
            **({"planets": planets} if planets is not None else {}),
        }, f, ensure_ascii=False, separators=(",", ":"))

    sizes = sum((out / x).stat().st_size for x in ("stars.bin", "stars.json")) / 1e6
    print(f"{n} stars ({n_named} named), {len(systems)} multi-star systems within {args.max_dist} pc "
          f"-> {out}/stars.bin, stars.json ({sizes:.1f} MB)", file=sys.stderr)


def match_planets(stars, path):
    """[[star index, host name, [planet, ...]], ...] for hosts found in `stars` (see the docstring)."""
    by_id = ({}, {}, {})  # gaia, hip, hd -> star index
    cells = {}  # coarse direction grid -> star indices, for the positional fallback
    for i, s in enumerate(stars):
        for k, v in enumerate(s["ids"]):
            if v:
                by_id[k].setdefault(v, i)
        cells.setdefault(tuple(math.floor(c * 20) for c in s["eq"]), []).append(i)

    hosts = {}
    with open(path, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            hosts.setdefault(row["hostname"], []).append(row)

    def num(v):
        x = fnum(v)
        return None if x is None or math.isnan(x) else x

    def rounded(v, digits=3):
        x = num(v)
        return None if x is None else float(f"{x:.{digits}g}")

    max_sep = math.radians(60 / 3600)
    out, misses = [], []
    for host, rows in hosts.items():
        r = rows[0]
        star = None
        for k, (col, prefix) in enumerate((("gaia_dr3_id", "Gaia DR3 "), ("hip_name", "HIP "), ("hd_name", "HD "))):
            v = (r.get(col) or "").strip()
            if v.startswith(prefix):
                star = by_id[k].get(v[len(prefix):].strip().split()[0])
                if star is not None:
                    break
        if star is None and num(r["ra"]) is not None and num(r["dec"]) is not None and num(r["sy_dist"]):
            ra, dec, d = math.radians(num(r["ra"])), math.radians(num(r["dec"])), num(r["sy_dist"])
            n = (math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec))
            c = tuple(math.floor(x * 20) for x in n)
            best = max_sep
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for dz in (-1, 0, 1):
                        for i in cells.get((c[0] + dx, c[1] + dy, c[2] + dz), ()):
                            s = stars[i]
                            sep = math.acos(max(-1.0, min(1.0, sum(a * b for a, b in zip(n, s["eq"])))))
                            if sep < best and abs(s["dist"] - d) < 0.25 * d:
                                best, star = sep, i
        if star is None:
            misses.append(host)
            continue
        planets = []
        for p in rows:
            transit = p["discoverymethod"] == "Transit"
            year = num(p["disc_year"])
            planets.append([
                p["pl_letter"] or p["pl_name"],
                rounded(p["pl_bmasse"]),
                p["pl_bmassprov"] == "Msini",
                rounded(p["pl_rade"]) if transit else None,
                rounded(p["pl_orbper"], 4),
                rounded(p["pl_orbsmax"]),
                rounded(p["pl_eqt"]),
                p["discoverymethod"],
                int(year) if year else None,
            ])
        planets.sort(key=lambda q: (q[4] is None, q[4] or 0, q[0]))  # inner to outer
        out.append([star, host, planets])
    out.sort()
    n_planets = sum(len(h[2]) for h in out)
    print(f"planets: {n_planets} around {len(out)} hosts matched; {len(misses)} hosts not in the map "
          f"(e.g. {', '.join(misses[:8])})", file=sys.stderr)
    return out


if __name__ == "__main__":
    main()
