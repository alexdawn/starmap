"""Propose real stars for unmatched BT systems and write bt_systems.csv.
Placement model (from bt_fit.py): BT bearing = -RA (exact for ~80% of name matches), BT radius ~ true distance.
Target locus for an unmatched system: RA = -bearing, distance = BT radius, any declination.
Cost (ly) = sqrt((r - r_bt)^2 + (r cos(dec) dRA)^2), x1.15 if spectral letter differs from MekHQ's, x1.15 if
the catalog type has no luminosity class. Greedy, nearest-to-Terra first, no star reused.
Writes data/lore/bt/bt_systems.csv and factions_legend.csv"""
import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import sys, json, re, math, csv, pickle
import numpy as np, pandas as pd
D = DATA
LY = 3.26156
B = json.load(open(W + '/bt/bt_raw.json')); FAC = B['factions']; SYS = B['systems']
N = {e['id']: e for e in json.load(open(W + '/bt/bt_names.json'))}
FIT = json.load(open(W + '/bt/fit_results.json'))['per_point']
RIDS = {d['id']: d for d in pickle.load(open(W + '/athyg_ids.pkl', 'rb'))}
SARNA = json.load(open(W + '/bt/dl/sarna/sarna_wikitext.json'))
LORE = {'Sol', 'Rigil Kentaurus', "Barnard's Star", 'Sirius', 'Ran', 'Vega', 'Procyon', '61 Cygni', 'Luyten 726-8'}

cols = ['id', 'hip', 'hd', 'gl', 'bayer', 'flam', 'con', 'proper', 'dist', 'x0', 'y0', 'z0', 'spect']
m = pd.read_csv(D + '/merged/merged_100pc.csv.gz', usecols=cols, dtype=str).fillna('')
a = pd.read_csv(D + '/raw/athyg_40.csv.gz', usecols=cols, dtype=str).fillna('')
ad = pd.to_numeric(a.dist, errors='coerce'); a = a[(ad > 100) & (ad < 800)]
pool = pd.concat([m.assign(in100=True), a.assign(in100=False)], ignore_index=True)
sp = pool.spect.str.strip()
v = sp.str.match(r'^[FGK]\d?(\.\d+)?\s*(V(?!I)|IV-V|V-IV)')
nocls = sp.str.match(r'^[FGK]\d?(\.\d+)?\s*$')
pool = pool[v | nocls].copy(); pool['tier'] = np.where(v[v | nocls], 0, 1)
pool = pool[~pool.proper.isin(LORE)]
used = {e['star_id'] for e in N.values() if 'star_id' in e and e.get('type') in ('exact-name', 'sarna-stated', 'fuzzy-name')}
pool = pool[~pool.id.isin(used)].reset_index(drop=True)
P = pool[['x0', 'y0', 'z0']].astype(float).values
pr = np.linalg.norm(P, axis=1) * LY
pra = np.arctan2(P[:, 1], P[:, 0]); pcd = np.hypot(P[:, 0], P[:, 1]) * LY  # r*cos(dec) in ly
letter = pool.spect.str.strip().str[0].values; tier = pool.tier.values
taken = np.zeros(len(pool), bool)
from scipy.spatial import cKDTree
TREE = cKDTree(P)
COMP = 0.05  # pc (~10,000 au): treat as same system, never split across BT systems
lore_pos = [[float(d[k]) for k in ('x0', 'y0', 'z0')] for d in RIDS.values() if d['proper'] in LORE]
used_pos = [[float(RIDS[i][k]) for k in ('x0', 'y0', 'z0')] for i in used]
for q in lore_pos + used_pos:
    taken[TREE.query_ball_point(q, COMP)] = True
# also same-system by catalog identity: shared Gliese number (minus component letter) or 'Name B' proper names
glbase = pool.gl.str.replace(r'[A-Z]+$', '', regex=True).values
propbase = pool.proper.str.replace(r'\s+[A-D]$', '', regex=True).values
def mark_system(gl, proper):
    gb = re.sub(r'[A-Z]+$', '', gl or '')
    if gb: taken[glbase == gb] = True
    pb = re.sub(r'\s+[A-D]$', '', proper or '')
    if pb: taken[propbase == pb] = True
for i in used: mark_system(RIDS[i]['gl'], RIDS[i]['proper'])
for d0 in RIDS.values():
    if d0['proper'] in LORE: mark_system(d0['gl'], d0['proper'])
print('companions of lore/name-matched stars excluded:', int(taken.sum()))
print('candidate pool', len(pool), 'within 100pc', int(pool.in100.sum()))

def star_label(d):
    if d.get('proper'): return d['proper']
    if d.get('bayer'): return f"{d['bayer']} {d['con']}"
    if d.get('flam'): return f"{d['flam']} {d['con']}"
    if d.get('gl'): return f"Gl {d['gl']}"
    if d.get('hip'): return f"HIP {d['hip']}"
    if d.get('hd'): return f"HD {d['hd']}"
    return f"AT-HYG {d['id']}"

def clean_wiki(t):
    t = re.sub(r'<ref[^>]*/>', '', t); t = re.sub(r'<ref.*?</ref>', '', t, flags=re.S)
    for _ in range(3): t = re.sub(r'\{\{[^{}]*\}\}', '', t)
    t = re.sub(r'\[\[(?:[^|\]]*\|)?([^\]]*)\]\]', r'\1', t); t = re.sub(r"'{2,}", '', t)
    t = re.sub(r'<[^>]+>', '', t)
    return re.sub(r'\s+', ' ', t).strip()

def sarna_desc(name):
    p = SARNA.get(re.split(r' \(', name)[0])
    if not p: return ''
    t = re.sub(r'<!--.*?-->', '', p['text'], flags=re.S)
    for h in ('===Planetary History===', '==System History==', '==System Description=='):
        i = t.find(h)
        if i < 0: continue
        body = t[i + len(h):]
        body = re.split(r'\n==[^=]', body)[0]  # stop at next level-2 section
        for para in re.split(r'\n\s*\n|\n(?==)', body):
            para = para.strip()
            if not para or para.startswith(('=', '{{', '*', '<!--', '[[File', '|')): continue
            c = clean_wiki(para)
            if len(c) > 40 and ' is located near ' not in c:
                return c
    return ''

def short(s, n=220):
    s = re.sub(r'^\d{4}\s*-\s*', '', s).strip()
    sents = re.split(r'(?<=[.!?])\s+', s)
    out = ''
    for x in sents:
        if len(out) + len(x) > n and out: break
        out = (out + ' ' + x).strip()
    return out[:n + 40]

rows = []
order = sorted(SYS, key=lambda s: math.hypot(s['x'], s['y']))
for s in order:
    e = N.get(s['id'], {})
    r_bt = math.hypot(s['x'], s['y'])
    row = dict(name=s['id'], bt_x=s['x'], bt_y=s['y'], bt_r_ly=round(r_bt, 2), bt_spectral=s['spect'] or '',
               faction_2750=s['fac']['2750'], faction_3025=s['fac']['3025'], faction_3067=s['fac']['3067'],
               faction_3151=s['fac']['3151'])
    desc = short(s['desc']); src = 'MekHQ/mm-data' if desc else ''
    if not desc:
        desc = short(sarna_desc(s['id'])); src = 'Sarna.net' if desc else ''
    row.update(description=desc, description_source=src)
    mt = e.get('type'); note = e.get('note', '')
    d = None; extra = {}
    if mt in ('exact-name', 'sarna-stated', 'fuzzy-name') and 'star_id' in e:
        d = RIDS[e['star_id']]
        f = FIT.get(s['id'])
        if f:
            extra = dict(bearing_dev_deg=round(f['bearing_dev'], 1), radius_ratio_bt_over_real=round(f['radial_ratio'], 2),
                         resid_lin60_ly=round(f['resid_lin60'], 1) if f['bt_r'] <= 60 else '')
            if abs(f['bearing_dev']) > 30: note += '; bearing off by %d deg: likely name reuse, not placement' % round(f['bearing_dev'])
        if s['id'] == 'Alphard (MH)': note += '; duplicate name (Alphard (FWL) is the placed one); excluded from fit'
        dist = float(d['dist'])
        row.update(star=star_label(d), star_gl=d['gl'], star_hip=d['hip'], star_hd=d['hd'], star_dist_pc=round(dist, 3),
                   star_spect=d['spect'], in_100pc=dist <= 100, match_type=mt)
    else:
        # proposed fill
        if mt == 'name-denied': note = 'catalog star of same name rejected: ' + note
        alpha = -math.atan2(s['y'], s['x'])
        dra = np.abs((pra - alpha + np.pi) % (2 * np.pi) - np.pi)
        cost = np.sqrt((pr - r_bt) ** 2 + (pcd * dra) ** 2)
        bl = (s['spect'] or ' ')[0]
        if bl in 'FGK': cost = cost * np.where(letter == bl, 1.0, 1.15)
        cost = cost * np.where(tier == 0, 1.0, 1.15)
        if r_bt < 326: cost = cost + np.where(pool.in100.values, 0, 1e6)
        cost[taken] = np.inf
        j = int(np.argmin(cost)); taken[j] = True
        taken[TREE.query_ball_point(P[j], COMP)] = True
        mark_system(pool.gl.iat[j], pool.proper.iat[j])
        d = pool.iloc[j].to_dict(); dist = float(d['dist'])
        note = (note + '; ' if note else '') + ('catalog type lacks luminosity class; ' if tier[j] else '') + 'placed by bearing=-RA, radius=BT distance'
        row.update(star=star_label(d), star_gl=d['gl'], star_hip=d['hip'], star_hd=d['hd'], star_dist_pc=round(dist, 3),
                   star_spect=d['spect'], in_100pc=dist <= 100, match_type='proposed-fill',
                   placement_offset_ly=round(float(cost[j] if np.isfinite(cost[j]) else -1), 1))
    row.update(star_athyg_id=d['id'] if d else '', notes=note.strip('; '), **extra)
    rows.append(row)

fields = ['name', 'bt_x', 'bt_y', 'bt_r_ly', 'bt_spectral', 'faction_2750', 'faction_3025', 'faction_3067', 'faction_3151',
          'description', 'description_source', 'star', 'star_gl', 'star_hip', 'star_hd', 'star_athyg_id', 'star_dist_pc',
          'star_spect', 'in_100pc', 'match_type', 'bearing_dev_deg', 'radius_ratio_bt_over_real', 'resid_lin60_ly',
          'placement_offset_ly', 'notes']
rows.sort(key=lambda r: r['name'].lower())
with open(W + '/bt/bt_systems.csv', 'w', newline='', encoding='utf-8') as f:
    w = csv.DictWriter(f, fieldnames=fields); w.writeheader()
    for r in rows: w.writerow({k: r.get(k, '') for k in fields})
used_codes = sorted({c for r in rows for k in fields if k.startswith('faction_') for c in str(r[k]).split('/') if c})
with open(W + '/bt/factions_legend.csv', 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f); w.writerow(['code', 'name'])
    for c in used_codes: w.writerow([c, FAC.get(c, '')])
import collections
print(collections.Counter(r['match_type'] for r in rows))
pf = [r for r in rows if r['match_type'] == 'proposed-fill']
off = np.array([r['placement_offset_ly'] for r in pf]); rr = np.array([r['bt_r_ly'] for r in pf])
for lo, hi in ((0, 60), (60, 326), (326, 1000), (1000, 1e9)):
    mm = (rr >= lo) & (rr < hi)
    if mm.any(): print(f'fill offsets BT r {lo}-{hi:g}: n={mm.sum()} median {np.median(off[mm]):.1f} ly, 90% {np.percentile(off[mm],90):.1f}')
print('fills in 100pc', sum(1 for r in pf if r['in_100pc']), 'desc filled', sum(1 for r in rows if r['description']))
print('fills with no-lum-class', sum(1 for r in pf if 'lacks luminosity' in r['notes']))
