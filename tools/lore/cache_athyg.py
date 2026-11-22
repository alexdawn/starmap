"""Cache every designated AT-HYG star (any distance) for name lookups: data/lore/athyg_ids.pkl.
Needs data/raw/athyg_40.csv.gz (npm run data:fetch-full). Takes a minute or two."""
import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403
import csv, gzip, pickle

KEEP = ('id', 'hip', 'hd', 'hr', 'gl', 'bayer', 'flam', 'con', 'proper', 'dist', 'x0', 'y0', 'z0', 'spect', 'ra', 'dec')
rows = []
with gzip.open(DATA + "/raw/athyg_40.csv.gz", "rt") as f:
    for d in csv.DictReader(f):
        if d['gl'] or d['hd'] or d['hip'] or d['hr'] or d['bayer'] or d['flam'] or d['proper']:
            rows.append({k: d[k] for k in KEEP})
pickle.dump(rows, open(W + "/athyg_ids.pkl", "wb"))
print(len(rows), "designated stars ->", W + "/athyg_ids.pkl")
