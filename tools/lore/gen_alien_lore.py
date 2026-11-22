#!/usr/bin/env python3
"""Write public/lore/alien.md from the resolved + filled Alien RPG star list."""
import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import json, re, sys
from collections import OrderedDict
from stars_index import Stars

OUT = LORE_OUT / "alien.md"
E = json.load(open(W + "/alien_resolved.json"))
F = {(o["alien"], o["map"][0], o["map"][1]): o for o in json.load(open(W + "/alien_fill.json"))}
st = Stars()

FACTIONS = {
    "Union Of Progressive Peoples": ("Union of Progressive Peoples", "#e05252"),
    "Three Worlds Empire": ("Three Worlds Empire", "#4cc3ef"),
    "Independent Core System Colonies": ("Independent Core System Colonies", "#e3d26f"),
    "United Americas": ("United Americas", "#7aa2ff"),
}
TAGS = OrderedDict([("capital", "#ffd166"), ("colony", "#06d6a0"), ("station", "#c77dff"), ("outpost", "#ff9f1c"),
                    ("frontier", "#2ec4b6"), ("weyland-yutani", "#f15bb5"), ("uncharted", "#8d99ae"), ("approximate", "#adb5bd")])

# notes = text after the coordinates on each doc line
notes = {}
for line in alien_doc_lines():
    m = re.match(r"^(.*?):?\s*\(?\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)?(.*)$", line.strip())
    if m:
        name = re.split(r"\s*\(", m.group(1))[0].strip().rstrip(":")
        t = m.group(4)
        t = re.sub(r"\(or -?[\d.]+, ?-?[\d.]+\)", "", t)
        t = re.sub(r"\(other[^)]*\)", "", t).strip(" .")
        notes[(name, float(m.group(2)), float(m.group(3)))] = t

def kind_tag(colony):
    c = colony.lower()
    for k, tag in (("station", "station"), ("outpost", "outpost"), ("depot", "outpost"), ("base", "station"),
                   ("facility", "station"), ("garrison", "station"), ("colony", "colony"), ("city", "colony")):
        if k in c: return tag
    return None

systems = OrderedDict()
skipped = []
for e in E:
    key = (e["name"], e["x"], e["y"])
    fill = F.get(key)
    if e["status"].startswith("match"):
        i, err = st.nearest(e["pos"])
        placement = "real"
    elif fill:
        # locate fill star in the app catalogue by name, falling back to position via the merged pickle
        i, err = st.nearest(fill["pos"])
        placement = "fill"
    else:
        skipped.append((e["name"], e["status"])); continue
    if err > 0.05:
        skipped.append((e["name"], f"nearest app star {err:.2f} pc away")); continue
    head = st.heading(i)
    if not head:
        skipped.append((e["name"], "no unique heading")); continue
    sid = st.system[i]
    s = systems.setdefault(sid, dict(heading=head, entries=[]))
    s["entries"].append(dict(e=e, fill=fill, placement=placement, note=notes.get(key, "")))

CATALOG_KEYS = ("gl:", "hd:", "hip:")
lines = [
    "title: Alien RPG — Core Systems & Frontier (2183)",
    *[f"tag {t}: {c}" for t, c in TAGS.items()],
    *[f"faction {n}: {c}" for n, c in FACTIONS.values()],
    "",
    "<!--",
    "Generated from the fan-compiled Alien RPG star list (original by InHarmsWay, updates by Gebohq),",
    "which transcribes the printed Alien RPG star map. That map is a polar plot around Sol: angle =",
    "galactic longitude, radius = true distance (~0.96 map units per parsec), galactic latitude dropped.",
    "Systems whose listed designation is not a nearby real star (Kepler/KOI targets, invented catalogue",
    "numbers, or numbers contradicting their map position) are placed on an unused real star at the",
    "same longitude and distance and tagged 'approximate'. Real named stars keep their real position",
    "even where the printed map draws them elsewhere. Rimward / Spinward / Trailward edge regions are omitted.",
    "Alien is a trademark of 20th Century Studios; this is unofficial fan reference material.",
    "-->",
    "",
]
for sid, s in systems.items():
    ents = s["entries"]
    first = ents[0]["e"]
    fac = next((FACTIONS[x["e"]["faction"]][0] for x in ents if x["e"]["faction"] in FACTIONS), None)
    colony_names = [c.strip() for x in ents for c in re.split(r",\s*(?![^\[]*\])", x["e"]["colony"]) if c.strip()]
    # rename when the setting uses a catalogue number or an invented star for this system
    rename = None
    if any(x["placement"] == "fill" or (x["e"]["key"] or "").startswith(CATALOG_KEYS) for x in ents):
        if colony_names: rename = colony_names[0]
        elif any(x["placement"] == "fill" for x in ents) or re.match(r"^(gl|gj|nn|hd|hip)\s*[\d.]", first["name"], re.I): rename = first["name"]
        else: rename = None
    if not rename and re.match(r"^(gl|gj|gaia|hd|hip|lhs|ltt)\b", s["heading"], re.I) and not re.match(r"^(gl|gj|nn|hd|hip)\s*[\d.]", first["name"], re.I):
        rename = first["name"]
    if rename and rename.lower() == s["heading"].lower(): rename = None
    tags = []
    if first["name"] == "Sol": tags.append("capital")
    for c in colony_names:
        t = kind_tag(c)
        if t and t not in tags: tags.append(t)
    if any(x["e"]["faction"] == "Frontier" for x in ents): tags.append("frontier")
    if any(x["e"]["faction"].startswith("Far Spinward") for x in ents): tags.append("weyland-yutani")
    if any(x["e"]["faction"] == "Unaffiliated" for x in ents): tags.append("uncharted")
    if any(x["placement"] == "fill" for x in ents): tags.append("approximate")

    lines.append(f"# {s['heading']}")
    if rename: lines.append(f"name: {rename}")
    if tags: lines.append("tags: " + ", ".join(dict.fromkeys(tags)))
    if fac: lines.append(f"faction: {fac}")
    for x in ents:
        e = x["e"]
        lines.append("")
        title = f"**{e['name']}**" + (f" — {e['colony']}" if e["colony"] else "")
        lines.append(title)
        lines.append("")
        aff = FACTIONS.get(e["faction"], (e["faction"],))[0]
        lines.append(f"- Affiliation: {aff}")
        note = re.sub(re.escape(e["faction"]) + r"\.?", "", x["note"], flags=re.I).strip(" .,")
        if note:
            lines.append(f"- Notes: {note}")
        lines.append(f"- Printed map position: {e['x']:g}, {e['y']:g}")
        if x["placement"] == "fill":
            why = "not a nearby real star" if e["status"] == "unresolved" else "its catalogue entry is elsewhere in the sky"
            lines.append(f"- Placement: stand-in star ({why}); within {x['fill']['miss_pc']} pc of the map position")
        elif e["status"] == "match-misplaced":
            lines.append("- Placement: real star; the printed map draws it somewhere else")
    lines.append("")

open(OUT, "w").write("\n".join(lines))
print(f"systems {len(systems)}, entries {sum(len(s['entries']) for s in systems.values())}, skipped {len(skipped)}")
for n, why in skipped: print("  skip", n, "-", why)
