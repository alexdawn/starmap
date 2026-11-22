"""Parse MegaMek mm-data canon planetary systems into bt_raw.json.
Reads data/lore/bt/dl/mmdata (see fetch.sh), writes data/lore/bt/bt_raw.json"""
import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import sys, os, json, glob, re, yaml

src, out = W + "/bt/dl/mmdata/data/universe", W + "/bt/bt_raw.json"
ERAS = [2750, 3025, 3067, 3151]

def v(x):
    if isinstance(x, dict) and 'value' in x:
        return x['value']
    return x

class L(yaml.SafeLoader): pass
# keep yes/no etc. harmless; dates stay strings because quoted

factions = {}
for f in glob.glob(os.path.join(src, 'factions', '*.yml')):
    try:
        d = yaml.load(open(f, encoding='utf-8'), Loader=L)
        factions[d['key']] = d.get('name', d['key'])
    except Exception:
        pass

def fac_at(events, year):
    cur = None
    for e in sorted(events, key=lambda e: str(e.get('date'))):
        try:
            y = int(str(e.get('date'))[:4])
        except Exception:
            continue
        if y > year:
            break
        if 'faction' in e and e['faction'] is not None:
            fv = v(e['faction'])
            if isinstance(fv, str):
                fv = [fv]
            cur = fv
    return cur

rows = []
for f in sorted(glob.glob(os.path.join(src, 'planetary_systems', 'canon_systems', '*.yml'))):
    d = yaml.load(open(f, encoding='utf-8'), Loader=L)
    planets = d.get('planet') or []
    slot = v(d.get('primarySlot'))
    prim = None
    for p in planets:
        if slot is not None and v(p.get('sysPos')) == slot:
            prim = p
    if prim is None and planets:
        prim = planets[0]
    ev = (prim or {}).get('event') or []
    desc = v((prim or {}).get('desc')) or ''
    if not desc:
        for p in planets:
            if v(p.get('desc')):
                desc = v(p.get('desc')); break
    desc = re.sub(r'\s+', ' ', str(desc)).strip()
    fac = {}
    for y in ERAS:
        fv = fac_at(ev, y)
        fac[y] = fv
    # first ever faction / settle date
    rows.append(dict(
        id=str(d['id']), file=os.path.basename(f),
        x=float(v(d['xcood'])), y=float(v(d['ycood'])),
        spect=v(d.get('spectralType')),
        primary=str(v((prim or {}).get('name')) or ''),
        desc=desc,
        fac={str(k): ('/'.join(x for x in val if x) if val else '') for k, val in fac.items()},
    ))
json.dump(dict(systems=rows, factions=factions), open(out, 'w'), indent=0)
print(len(rows), 'systems', len(factions), 'factions')
