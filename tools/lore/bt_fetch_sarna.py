"""Batch-fetch Sarna.net wikitext for BT system names (50 titles/request, 1.5 s apart).
Writes data/lore/bt/dl/sarna/sarna_wikitext.json"""
import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import sys, json, re, time, urllib.request, urllib.parse, os
raw, outdir = W + "/bt/bt_raw.json", W + "/bt/dl/sarna"
os.makedirs(outdir, exist_ok=True)
names = sorted({re.split(r' \(', s['id'])[0] for s in json.load(open(raw))['systems']})
out = {}
for i in range(0, len(names), 50):
    batch = names[i:i+50]
    q = dict(action='query', prop='revisions', rvprop='content', rvslots='main', redirects='1',
             format='json', titles='|'.join(batch))
    url = 'https://www.sarna.net/wiki/api.php?' + urllib.parse.urlencode(q)
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (research script)'})
    d = json.load(urllib.request.urlopen(req, timeout=60))
    redir = {r['from']: r['to'] for r in d['query'].get('redirects', [])}
    norm = {r['from']: r['to'] for r in d['query'].get('normalized', [])}
    pages = {p['title']: p for p in d['query']['pages'].values()}
    for n in batch:
        t = redir.get(norm.get(n, n), norm.get(n, n))
        p = pages.get(t)
        if p and 'revisions' in p:
            out[n] = dict(title=t, text=p['revisions'][0]['slots']['main']['*'])
    print(i, len(out), flush=True)
    time.sleep(1.5)
json.dump(out, open(os.path.join(outdir, 'sarna_wikitext.json'), 'w'))
