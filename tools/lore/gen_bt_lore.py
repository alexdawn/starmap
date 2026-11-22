#!/usr/bin/env python3
"""Write public/lore/battletech.md from the subagent's bt_systems.csv (systems placed within 100 pc)."""
import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import csv, gzip, sys
from collections import OrderedDict
OUT = LORE_OUT / "battletech.md"
from stars_index import Stars

B = W + "/bt/"
legend = {r["code"]: r["name"] for r in csv.DictReader(open(B + "factions_legend.csv"))}
legend["CS"] = "ComStar"
COLORS = {"FS": "#ffd166", "LA": "#4cc3ef", "DC": "#e05252", "CC": "#3ddc97", "FWL": "#c77dff", "CS": "#f1f1f1",
          "TH": "#f1f1f1", "OA": "#7aa2ff", "MOC": "#f78fb3", "TC": "#e3d26f", "MH": "#ff9f1c", "FRR": "#8ecae6"}
TAGS = OrderedDict([("capital", "#ffd166"), ("contested", "#ef476f"), ("abandoned", "#8d99ae"), ("approximate", "#adb5bd")])
ERA = "faction_3025"
CAPITALS = {"New Avalon", "Tharkad", "Luthien", "Sian", "Atreus", "Terra", "Alphard", "Canopus", "Taurus", "Rasalhague"}

rows = [r for r in csv.DictReader(open(B + "bt_systems.csv")) if r["in_100pc"] == "True" and r["star_athyg_id"]]
ids = {r["star_athyg_id"] for r in rows}
pos = {}
with gzip.open(DATA + "/merged/merged_100pc.csv.gz", "rt") as f:
    for d in csv.DictReader(f):
        if d["id"] in ids: pos[d["id"]] = [float(d["x0"]), float(d["y0"]), float(d["z0"])]
st = Stars()

def fname(code):
    return " / ".join(legend.get(c, c) for c in code.split("/")) if code else "—"

systems, skipped = OrderedDict(), []
for r in rows:
    p = pos.get(r["star_athyg_id"])
    if not p: skipped.append((r["name"], "star not in merged catalogue")); continue
    i, err = st.nearest(p)
    if err > 0.05: skipped.append((r["name"], f"nearest app star {err:.2f} pc")); continue
    head = st.heading(i)
    if not head: skipped.append((r["name"], "no unique heading")); continue
    systems.setdefault(st.system[i], dict(heading=head, rows=[]))["rows"].append(r)

used_f = OrderedDict()
out = []
for s in systems.values():
    rs = s["rows"]; r0 = rs[0]
    code = r0[ERA].split("/")[0]
    fac = legend.get(code) if code and code not in ("ABN", "UND", "IND") else None
    if fac: used_f[code] = fac
    tags = []
    if any(r["name"] in CAPITALS for r in rs): tags.append("capital")
    if "/" in r0[ERA]: tags.append("contested")
    if code == "ABN": tags.append("abandoned")
    if all(r["match_type"] == "proposed-fill" for r in rs): tags.append("approximate")
    name = " / ".join(r["name"] for r in rs)
    if r0["name"] == "Terra": name = None
    out.append(f"# {s['heading']}")
    if name and name.lower() != s["heading"].lower(): out.append(f"name: {name}")
    if tags: out.append("tags: " + ", ".join(tags))
    if fac: out.append(f"faction: {fac}")
    for r in rs:
        out.append("")
        if len(rs) > 1: out.append(f"**{r['name']}**\n")
        if r["description"]: out.append(r["description"].strip() + "\n")
        out.append(f"- 2750: {fname(r['faction_2750'])} · 3025: {fname(r['faction_3025'])} · "
                   f"3067: {fname(r['faction_3067'])} · 3151: {fname(r['faction_3151'])}")
        if r["bt_spectral"]: out.append(f"- Star (BattleTech): {r['bt_spectral']}")
        out.append(f"- Map position: {float(r['bt_x']):.1f}, {float(r['bt_y']):.1f} ly from Terra")
        if r["match_type"] == "proposed-fill":
            out.append(f"- Placement: stand-in star at the system's bearing and distance (offset {r['placement_offset_ly']} ly)")
        out.append(f"- Source: {r['description_source'] or 'mm-data'}")
    out.append("")

head = [
    "title: BattleTech — Inner Sphere (factions as of 3025)",
    *[f"tag {t}: {c}" for t, c in TAGS.items()],
    *[f"faction {n}: {COLORS[c]}" for c, n in used_f.items() if c in COLORS],
    "",
    "<!--",
    "Generated from MegaMek mm-data canon_systems (CC BY-NC-SA 4.0) and Sarna.net (CC BY-NC-SA 3.0).",
    "Only systems that land within this map's 100 pc are included. BattleTech's map is a polar plot:",
    "bearing from Terra = real right ascension (mirrored), declination discarded, distance roughly true",
    "within ~30 ly. Systems named after real stars sit on that star; others are on a stand-in F/G/K star",
    "at the same bearing and distance (tagged 'approximate'). Territory shows 3025 owners; other eras",
    "are listed in each entry. BattleTech is a trademark of The Topps Company / Catalyst Game Labs;",
    "unofficial, non-commercial fan reference material.",
    "-->",
    "",
]
open(OUT, "w").write("\n".join(head + out))
print(f"systems {len(systems)}, entries {sum(len(s['rows']) for s in systems.values())}, skipped {len(skipped)}")
for n, w in skipped[:20]: print("  skip", n, "-", w)
