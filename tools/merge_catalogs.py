#!/usr/bin/env python3
"""Merge AT-HYG v4.0 with Gaia GCNS and CNS5 for a volume-complete 100 pc sample.

AT-HYG is Tycho-2 based (complete to V~11) plus Gliese stars, so it misses most
faint red dwarfs and white dwarfs beyond ~15 pc. This script adds:

  * CNS5  (Golovin et al. 2023, VizieR J/A+A/670/A19/cns5): 5931 objects <= 25 pc,
           incl. brown dwarfs and stars without Gaia astrometry. GJ designations.
  * GCNS  (Gaia Collaboration, Smart et al. 2021, VizieR J/A+A/649/A6/table1c):
           331312 Gaia EDR3 objects with parallax > 8 mas (~<= 120 pc).

AT-HYG rows are kept verbatim and always win. Catalogue objects are added only if
they are not already in AT-HYG (Gaia source_id match first; then HIP / GJ for
CNS5 objects without Gaia; then a positional + distance + magnitude match
against AT-HYG stars whose own Gaia id is absent from GCNS/CNS5).

For Gaia-only objects absolute V and B-V are derived from G and BP-RP:
  G - V   = -0.02704 + 0.01424 c - 0.2156 c^2 + 0.01426 c^3, c = BP-RP
            (Gaia DR3 documentation, sec. 5.5.1, Table 5.9; Riello et al. 2021)
  B - V   interpolated from BP-RP along the dwarf sequence (Pecaut & Mamajek 2013,
            updated table "A Modern Mean Dwarf Stellar Color and Effective
            Temperature Sequence", E. Mamajek)
Missing / unreliable BP (BP flux S/N < 10, typical for faint red objects) ->
BP-RP estimated from G-RP, or from absolute G along the main sequence
(white-dwarf candidates with WDprob >= 0.5 get BP-RP = 0.3 instead).

Output: data/merged/merged_100pc.csv.gz in the AT-HYG schema (+ src, wd, bd
columns), readable unchanged by tools/build_stars.py.

Usage:
  python3 -I tools/merge_catalogs.py [--athyg data/raw/athyg_40.csv.gz]
         [--max-dist 100] [--gcns-prob 0.9] [--out data/merged/merged_100pc.csv.gz]
Stdlib only.
"""

import argparse
import csv
import gzip
import io
import math
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"

MIRRORS = [
    "https://vizier.cds.unistra.fr/viz-bin/asu-tsv",
    "https://vizier.cfa.harvard.edu/viz-bin/asu-tsv",
    "https://vizier.iucaa.in/viz-bin/asu-tsv",
]

GCNS_SRC = "J/A+A/649/A6/table1c"
GCNS_COLS = ["GaiaEDR3", "RA_ICRS", "DE_ICRS", "Plx", "e_Plx", "pmRA", "pmDE", "Gmag",
             "BPmag", "RFBP", "RPmag", "RFRP", "RUWE", "GCNSprob", "WDprob",
             "Dist16", "Dist50", "Dist84"]
CNS5_SRC = "J/A+A/670/A19/cns5"
CNS5_COLS = ["CNS5", "GJ", "Comp", "NComp", "GaiaDR3", "HIP", "RAJ2000", "DEJ2000",
             "Epoch", "plx", "e_plx", "pmRA", "pmDE", "Gmag", "BPmag", "RPmag",
             "GHIPmag", "Gmagr", "(G-RP)r", "Jmag", "Ksmag", "W1mag"]

EXTRA_COLS = ["src", "wd", "bd"]

# --- photometric relations ------------------------------------------------------

# (BP-RP, B-V) along the dwarf sequence, after Pecaut & Mamajek (2013, updated).
BPRP_BV = [(-0.40, -0.32), (-0.20, -0.17), (0.00, 0.00), (0.24, 0.16), (0.41, 0.30),
           (0.59, 0.44), (0.75, 0.59), (0.82, 0.65), (0.98, 0.82), (1.20, 0.99),
           (1.43, 1.15), (1.65, 1.33), (1.84, 1.43), (1.97, 1.47), (2.24, 1.50),
           (2.48, 1.52), (2.86, 1.63), (3.29, 1.83), (4.00, 2.00), (4.36, 2.06),
           (4.60, 2.10), (5.20, 2.20)]
# (BP-RP, G-RP) dwarf sequence, used to infer BP-RP when only G-RP is usable.
BPRP_GRP = [(-0.40, -0.20), (0.00, 0.00), (0.82, 0.48), (1.43, 0.80), (1.84, 1.00),
            (2.50, 1.20), (3.30, 1.37), (4.00, 1.48), (4.60, 1.55), (5.20, 1.62)]
# (M_G, BP-RP) main sequence, for objects with no usable colour at all.
MG_BPRP = [(-1.0, -0.15), (1.0, 0.10), (2.0, 0.30), (3.0, 0.50), (4.0, 0.70),
           (5.0, 0.85), (6.0, 1.05), (7.0, 1.35), (8.0, 1.75), (9.0, 2.15),
           (10.0, 2.45), (11.0, 2.75), (12.0, 3.05), (13.0, 3.45), (14.0, 3.95),
           (15.0, 4.35), (16.0, 4.60), (17.0, 4.90), (18.0, 5.20)]


def interp(table, x):
    if x <= table[0][0]:
        return table[0][1]
    for (x0, y0), (x1, y1) in zip(table, table[1:]):
        if x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return table[-1][1]


def interp_inv(table, y):
    return interp([(b, a) for a, b in table], y)


def g_minus_v(bprp):
    # DR3 relation is valid for -0.5 < BP-RP < 2.75; extrapolation to ~5 tracks the
    # Mamajek M_V - M_G for late M dwarfs to ~0.2 mag, so clamp there.
    c = max(-0.5, min(5.0, bprp))
    return -0.02704 + 0.01424 * c - 0.2156 * c * c + 0.01426 * c ** 3


def fnum(s):
    try:
        v = float(s)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def photometry(g, bp, rp, rfbp, dist, wdprob=None, grp=None):
    """Return (V, absV, B-V, wd, bd, colour_source) from Gaia photometry."""
    dm = 5.0 * math.log10(dist) - 5.0
    absg = g - dm
    wd = wdprob is not None and wdprob >= 0.5
    bprp, how = None, None
    if bp is not None and rp is not None and (rfbp is None or rfbp >= 10):
        bprp, how = bp - rp, "bprp"
    elif grp is None and rp is not None:
        grp = g - rp
    if bprp is None and grp is not None and not wd:
        bprp, how = interp_inv(BPRP_GRP, grp), "grp"
    if bprp is None:
        bprp, how = (0.3, "wd") if wd else (interp(MG_BPRP, absg), "absG")
    v = g - g_minus_v(bprp)
    absv = v - dm
    bv = 0.0 if (wd and how == "wd") else interp(BPRP_BV, bprp)
    if wd and how == "bprp":
        # WD colours: B-V ~ 0.8 * (BP-RP) - 0.1 is adequate for display.
        bv = max(-0.3, 0.8 * bprp - 0.1)
    bd = (not wd) and absg >= 16.5
    return v, absv, bv, wd, bd, how


# --- download / parse -----------------------------------------------------------

def fetch(source, cols, dest):
    if dest.exists() and dest.stat().st_size > 1000:
        print(f"using cached {dest}", file=sys.stderr)
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    query = [("-source", source), ("-out.max", "unlimited"), ("-out", ",".join(cols)),
             ("-oc.form", "dec")]
    errors = []
    for base in MIRRORS:
        url = base + "?" + urllib.parse.urlencode(query)
        print(f"downloading {source} from {base} ...", file=sys.stderr)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "starmap-catalog-merge/1.0",
                                                       "Accept-Encoding": "gzip"})
            with urllib.request.urlopen(req, timeout=900) as resp:
                data = resp.read()
                if resp.headers.get("Content-Encoding") == "gzip":
                    data = gzip.decompress(data)
            text = data.decode("utf-8", "replace")
            if "#Column" not in text[:20000]:
                raise ValueError("response is not a VizieR TSV")
            tmp = dest.with_suffix(".part")
            with gzip.open(tmp, "wt", encoding="utf-8") as f:
                f.write(text)
            tmp.rename(dest)
            return
        except Exception as e:  # try next mirror
            errors.append(f"{base}: {e}")
            print(f"  failed: {e}", file=sys.stderr)
    raise SystemExit("all VizieR mirrors failed:\n  " + "\n  ".join(errors))


def read_vizier_tsv(path):
    """Yield dicts from a VizieR asu-tsv file (header, units, dashes, data)."""
    with gzip.open(path, "rt", encoding="utf-8") as f:
        lines = (ln.rstrip("\n") for ln in f)
        header = None
        skip = 0
        for ln in lines:
            if not ln or ln.startswith("#"):
                continue
            if header is None:
                header = [h.strip() for h in ln.split("\t")]
                skip = 2  # units + dashes
                continue
            if skip:
                skip -= 1
                continue
            vals = [v.strip() for v in ln.split("\t")]
            yield dict(zip(header, vals))


# --- geometry -------------------------------------------------------------------

def unit(ra_deg, dec_deg):
    ra, dec = math.radians(ra_deg), math.radians(dec_deg)
    return (math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec))


CELL = 0.0015  # rad (~309") - positional grid on the unit sphere


def cell_key(u):
    return (int(math.floor(u[0] / CELL)), int(math.floor(u[1] / CELL)), int(math.floor(u[2] / CELL)))


class SkyIndex:
    def __init__(self):
        self.cells = {}

    def add(self, u, item):
        self.cells.setdefault(cell_key(u), []).append((u, item))

    def near(self, u, radius_rad):
        cx, cy, cz = cell_key(u)
        c2 = 2.0 * math.sin(radius_rad / 2.0)
        c2 *= c2
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    for v, item in self.cells.get((cx + dx, cy + dy, cz + dz), ()):
                        d2 = (u[0] - v[0]) ** 2 + (u[1] - v[1]) ** 2 + (u[2] - v[2]) ** 2
                        if d2 <= c2:
                            yield item


def gl_parts(gl):
    """'822.1C' -> ('822.1', 'C'); 'GJ 1001 BC' style tolerated."""
    s = (gl or "").replace(" ", "")
    i = 0
    while i < len(s) and (s[i].isdigit() or s[i] == "."):
        i += 1
    return s[:i].rstrip("."), s[i:].upper()


# --- main -----------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--athyg", default=str(RAW / "athyg_40.csv.gz"))
    ap.add_argument("--gcns", default=str(RAW / "gcns" / "gcns_table1c.tsv.gz"))
    ap.add_argument("--cns5", default=str(RAW / "cns5" / "cns5.tsv.gz"))
    ap.add_argument("--max-dist", type=float, default=100.0)
    ap.add_argument("--gcns-prob", type=float, default=0.9,
                    help="minimum GCNSprob (table1c already requires > 0.38)")
    ap.add_argument("--out", default=str(ROOT / "data" / "merged" / "merged_100pc.csv.gz"))
    args = ap.parse_args()
    t0 = time.time()

    fetch(CNS5_SRC, CNS5_COLS, Path(args.cns5))
    fetch(GCNS_SRC, GCNS_COLS, Path(args.gcns))

    # Gaia ids present in the catalogues, so positional dedup only targets AT-HYG
    # stars whose own Gaia id is NOT in them (missing or a different/old id).
    cat_gaia = set()
    gcns_rows = list(read_vizier_tsv(Path(args.gcns)))
    cns5_rows = list(read_vizier_tsv(Path(args.cns5)))
    for r in gcns_rows:
        if r.get("GaiaEDR3"):
            cat_gaia.add(int(r["GaiaEDR3"]))
    for r in cns5_rows:
        if r.get("GaiaDR3"):
            cat_gaia.add(int(r["GaiaDR3"]))
    print(f"GCNS rows {len(gcns_rows)}, CNS5 rows {len(cns5_rows)}", file=sys.stderr)

    # ---- AT-HYG pass ----
    athyg_gaia, athyg_hip, athyg_gl = set(), set(), {}
    index = SkyIndex()
    kept = []
    with gzip.open(args.athyg, "rt", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fields = list(reader.fieldnames) + EXTRA_COLS
        for row in reader:
            if row["gaia"]:
                athyg_gaia.add(int(row["gaia"]))
            d = fnum(row["dist"])
            if d is None or d <= 0 or d >= 100000 or d > args.max_dist * 1.25:
                continue
            if row["hip"]:
                athyg_hip.add(row["hip"])
            if row["gl"]:
                base, comp = gl_parts(row["gl"])
                athyg_gl.setdefault(base, set()).add(comp)
            ra, dec = fnum(row["ra"]), fnum(row["dec"])
            if ra is not None and dec is not None and not (row["gaia"] and int(row["gaia"]) in cat_gaia):
                index.add(unit(ra * 15.0, dec), (d, fnum(row["mag"]), row["id"]))
            if d <= args.max_dist:
                row.update(src="athyg", wd="", bd="")
                kept.append(row)
    print(f"AT-HYG: {len(kept)} rows <= {args.max_dist} pc ({time.time() - t0:.0f}s)", file=sys.stderr)

    added = []
    stats = {"cns5_gaia": 0, "cns5_hip": 0, "cns5_gl": 0, "cns5_pos": 0, "cns5_nodata": 0,
             "cns5_far": 0, "gcns_gaia": 0, "gcns_dupcns5": 0, "gcns_pos": 0,
             "gcns_lowprob": 0, "gcns_nodata": 0, "gcns_far": 0, "colour": {}}
    next_id = 10_000_000

    def pos_dup(u, d, v, pm_mas, epoch_gap):
        tol = math.radians((2.0 + pm_mas / 1000.0 * epoch_gap) / 3600.0)
        tol = min(tol, math.radians(300.0 / 3600.0))
        for od, omag, oid in index.near(u, tol):
            if abs(od - d) > 0.25 * max(od, d) + 1.0:
                continue
            if omag is not None and v is not None and abs(omag - v) > 2.0:
                continue
            return oid
        return None

    def make_row(ra, dec, d, v, absv, bv, src, gaia="", hip="", gl="", wd=False, bd=False):
        nonlocal next_id
        u = unit(ra, dec)
        row = dict.fromkeys(fields, "")
        row.update(id=str(next_id), gaia=gaia, hip=hip, gl=gl,
                   ra=f"{ra / 15.0:.8f}", dec=f"{dec:.8f}", dist=f"{d:.4f}",
                   x0=f"{u[0] * d:.4f}", y0=f"{u[1] * d:.4f}", z0=f"{u[2] * d:.4f}",
                   mag=f"{v:.3f}", absmag=f"{absv:.3f}", ci=f"{bv:.3f}",
                   pos_src=src, dist_src=src, mag_src=src, src=src,
                   wd="1" if wd else "", bd="1" if bd else "")
        next_id += 1
        return row, u

    # ---- CNS5 pass (curated <= 25 pc, carries GJ names) ----
    added_gaia = set()
    for r in cns5_rows:
        gaia = r.get("GaiaDR3", "")
        plx = fnum(r.get("plx"))
        ra, dec = fnum(r.get("RAJ2000")), fnum(r.get("DEJ2000"))
        if not plx or plx <= 0 or ra is None or dec is None:
            stats["cns5_nodata"] += 1
            continue
        d = 1000.0 / plx
        if d > args.max_dist:
            stats["cns5_far"] += 1
            continue
        if gaia and int(gaia) in athyg_gaia:
            stats["cns5_gaia"] += 1
            continue
        gj, comp = r.get("GJ", "").strip(), r.get("Comp", "").strip().upper()
        if not gaia:
            if r.get("HIP") and r["HIP"] in athyg_hip:
                stats["cns5_hip"] += 1
                continue
            if gj and gj in athyg_gl:
                have = athyg_gl[gj]
                if not comp or "" in have or any(set(comp) & set(c) for c in have):
                    stats["cns5_gl"] += 1
                    continue
        g = fnum(r.get("Gmagr")) or fnum(r.get("Gmag")) or fnum(r.get("GHIPmag"))
        bp, rp = fnum(r.get("BPmag")), fnum(r.get("RPmag"))
        if g is not None:
            grp = fnum(r.get("(G-RP)r"))
            v, absv, bv, wd, bd, how = photometry(g, bp, rp, None, d, grp=grp if bp is None else None)
            if absv > 15.5 and how in ("absG", "grp") and g - 5 * math.log10(d) + 5 > 16:
                bd = True
        else:
            j = fnum(r.get("Jmag"))
            w1 = fnum(r.get("W1mag"))
            if j is not None:
                v = j + 9.0      # L/T dwarfs: V-J ~ 8-10 (very rough)
            elif w1 is not None:
                v = w1 + 12.0    # late T / Y dwarfs (very rough)
            else:
                stats["cns5_nodata"] += 1
                continue
            absv = v - 5 * math.log10(d) + 5
            bv, wd, bd, how = 2.2, False, True, "nir"
        pm = math.hypot(fnum(r.get("pmRA")) or 0.0, fnum(r.get("pmDE")) or 0.0)
        epoch = fnum(r.get("Epoch")) or 2016.0
        u = unit(ra, dec)
        dup = pos_dup(u, d, v, pm, abs(epoch - 2000.0) + 20.0)
        if dup:
            stats["cns5_pos"] += 1
            continue
        stats["colour"]["cns5_" + how] = stats["colour"].get("cns5_" + how, 0) + 1
        gl = (gj + comp) if gj and not gj.startswith("-") else ""
        row, u = make_row(ra, dec, d, v, absv, bv, "CNS5", gaia=gaia, hip=r.get("HIP", ""),
                          gl=gl, wd=wd, bd=bd)
        added.append(row)
        if gaia:
            added_gaia.add(int(gaia))
        else:
            index.add(u, (d, v, row["id"]))
    n_cns5 = len(added)
    print(f"CNS5: added {n_cns5}", file=sys.stderr)

    # ---- GCNS pass ----
    for r in gcns_rows:
        gaia = int(r["GaiaEDR3"])
        if gaia in athyg_gaia:
            stats["gcns_gaia"] += 1
            continue
        if gaia in added_gaia:
            stats["gcns_dupcns5"] += 1
            continue
        prob = fnum(r.get("GCNSprob"))
        if prob is None or prob < args.gcns_prob:
            stats["gcns_lowprob"] += 1
            continue
        g = fnum(r.get("Gmag"))
        ra, dec = fnum(r.get("RA_ICRS")), fnum(r.get("DE_ICRS"))
        d = fnum(r.get("Dist50"))  # kpc in table1c
        d = d * 1000.0 if d is not None and d > 0 else None
        if d is None:
            plx = fnum(r.get("Plx"))
            d = 1000.0 / plx if plx and plx > 0 else None
        if g is None or ra is None or dec is None or d is None:
            stats["gcns_nodata"] += 1
            continue
        if d > args.max_dist:
            stats["gcns_far"] += 1
            continue
        v, absv, bv, wd, bd, how = photometry(g, fnum(r.get("BPmag")), fnum(r.get("RPmag")),
                                              fnum(r.get("RFBP")), d, fnum(r.get("WDprob")))
        pm = math.hypot(fnum(r.get("pmRA")) or 0.0, fnum(r.get("pmDE")) or 0.0)
        u = unit(ra, dec)
        if pos_dup(u, d, v, pm, 26.0):
            stats["gcns_pos"] += 1
            continue
        stats["colour"]["gcns_" + how] = stats["colour"].get("gcns_" + how, 0) + 1
        row, _ = make_row(ra, dec, d, v, absv, bv, "GCNS", gaia=str(gaia), wd=wd, bd=bd)
        added.append(row)
    print(f"GCNS: added {len(added) - n_cns5}", file=sys.stderr)

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(out, "wt", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fields)
        w.writeheader()
        w.writerows(kept)
        w.writerows(added)

    # ---- summary ----
    print("\nmatch/skip stats:", {k: v for k, v in stats.items() if k != "colour"}, file=sys.stderr)
    print("colour sources:", stats["colour"], file=sys.stderr)
    shells = [5, 10, 20, 30, 50, 75, 100]
    shells = [s for s in shells if s <= args.max_dist]

    def counts(rows):
        ds = [float(r["dist"]) for r in rows if fnum(r.get("absmag")) is not None]
        return [sum(1 for d in ds if d <= s) for s in shells]

    before, after = counts(kept), counts(kept + added)
    nwd = sum(1 for r in added if r["wd"])
    nbd = sum(1 for r in added if r["bd"])
    print(f"\n{'<=pc':>5} {'before':>8} {'dens':>7} {'after':>8} {'dens':>7}  (stars/pc^3)", file=sys.stderr)
    for s, b, a in zip(shells, before, after):
        vol = 4.0 / 3.0 * math.pi * s ** 3
        print(f"{s:>5} {b:>8} {b / vol:>7.4f} {a:>8} {a / vol:>7.4f}", file=sys.stderr)
    print(f"\nadded {len(added)} ({nwd} WD candidates, {nbd} likely brown/late-M dwarfs); "
          f"wrote {len(kept) + len(added)} rows -> {out} ({time.time() - t0:.0f}s)", file=sys.stderr)


if __name__ == "__main__":
    main()
