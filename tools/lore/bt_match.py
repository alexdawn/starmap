"""Match BattleTech systems (bt_raw.json) to AT-HYG stars by name.
Writes data/lore/bt/bt_names.json"""
import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import sys, json, re, pickle, unicodedata, difflib
R = pickle.load(open(W + '/athyg_ids.pkl', 'rb'))
B = json.load(open(W + '/bt/bt_raw.json'))['systems']

GREEK = {"alpha":"Alp","beta":"Bet","gamma":"Gam","delta":"Del","epsilon":"Eps","zeta":"Zet","eta":"Eta",
         "theta":"The","iota":"Iot","kappa":"Kap","lambda":"Lam","mu":"Mu","nu":"Nu","xi":"Xi","omicron":"Omi",
         "pi":"Pi","rho":"Rho","sigma":"Sig","tau":"Tau","upsilon":"Ups","phi":"Phi","chi":"Chi","psi":"Psi","omega":"Ome"}
CON = {"andromedae":"And","antliae":"Ant","apodis":"Aps","aquarii":"Aqr","aquilae":"Aql","arae":"Ara","arietis":"Ari",
 "aurigae":"Aur","bootis":"Boo","caeli":"Cae","camelopardalis":"Cam","cancri":"Cnc","canum venaticorum":"CVn",
 "canis majoris":"CMa","canis minoris":"CMi","capricorni":"Cap","carinae":"Car","cassiopeiae":"Cas","centauri":"Cen",
 "cephei":"Cep","ceti":"Cet","chamaeleontis":"Cha","circini":"Cir","columbae":"Col","comae berenices":"Com",
 "coronae australis":"CrA","coronae borealis":"CrB","corvi":"Crv","crateris":"Crt","crucis":"Cru","cygni":"Cyg",
 "delphini":"Del","doradus":"Dor","draconis":"Dra","equulei":"Equ","eridani":"Eri","fornacis":"For","geminorum":"Gem",
 "gruis":"Gru","herculis":"Her","horologii":"Hor","hydrae":"Hya","hydri":"Hyi","indi":"Ind","lacertae":"Lac",
 "leonis":"Leo","leonis minoris":"LMi","leporis":"Lep","librae":"Lib","lupi":"Lup","lyncis":"Lyn","lyrae":"Lyr",
 "mensae":"Men","microscopii":"Mic","monocerotis":"Mon","muscae":"Mus","normae":"Nor","octantis":"Oct",
 "ophiuchi":"Oph","orionis":"Ori","pavonis":"Pav","pegasi":"Peg","persei":"Per","phoenicis":"Phe","pictoris":"Pic",
 "piscium":"Psc","piscis austrini":"PsA","puppis":"Pup","pyxidis":"Pyx","reticuli":"Ret","sagittae":"Sge",
 "sagittarii":"Sgr","scorpii":"Sco","sculptoris":"Scl","scuti":"Sct","serpentis":"Ser","sextantis":"Sex","tauri":"Tau",
 "telescopii":"Tel","trianguli":"Tri","trianguli australis":"TrA","tucanae":"Tuc","ursae majoris":"UMa",
 "ursae minoris":"UMi","velorum":"Vel","virginis":"Vir","volantis":"Vol","vulpeculae":"Vul"}

# BT name -> catalog key, with the reason. 'sarna' = Sarna/lore states the real star.
ALIAS = {
    "terra": ("proper:Sol", "exact-name", "Terra = Sol"),
    "rigil kentarus": ("proper:Rigil Kentaurus", "sarna-stated", "Sarna Notes: meant to represent Alpha Centauri"),
    "new earth": ("bayer:Tau Cet", "sarna-stated", "MekHQ/Sarna: New Earth = Tau Ceti IV (renamed 2116)"),
    "tau ceti": ("bayer:Tau Cet", "sarna-stated", "Tau Ceti IV = New Earth"),
    # BT spelling variants of real star names (reviewed by hand; excluded from the main fit)
    "albalii": ("proper:Albali", "fuzzy-name", "spelling variant of Albali (Eps Aqr)"),
    "beten kaitos": ("proper:Baten Kaitos", "fuzzy-name", "spelling variant of Baten Kaitos (Zet Cet)"),
    "celano": ("proper:Celaeno", "fuzzy-name", "spelling variant of Celaeno (Pleiades)"),
    "mesartim": ("proper:Mesarthim", "fuzzy-name", "spelling variant of Mesarthim (Gam Ari)"),
    "sterope": ("proper:Asterope", "fuzzy-name", "Sterope = Asterope (Pleiades)"),
    "zebeneschamali": ("proper:Zubeneschamali", "fuzzy-name", "spelling variant of Zubeneschamali (Bet Lib)"),
    "wazan": ("proper:Wazn", "fuzzy-name", "spelling variant of Wazn (Bet Col)"),
    "arkab": ("proper:Arkab Prior", "fuzzy-name", "Arkab = Arkab Prior/Posterior (Bet Sgr)"),
    "capolla": ("proper:Capella", "fuzzy-name", "possible misspelling of Capella (Capella itself is a separate BT system)"),
}
# BT names that equal a catalog name but where the source says it is NOT that star
DENY = {"antares": "Sarna Notes: 'not the real life star Antares, but a smaller, nearby star named after it'"}

def norm(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r"[^a-z0-9' ]", ' ', s).strip()

proper = {}
for d in R:
    if d['proper']:
        proper.setdefault(norm(d['proper']), []).append(d)

def pick(c):
    if not c: return None
    c = sorted(c, key=lambda d: (d['gl'][-1:] not in ('A', ''), d['hip'] == ''))
    return c[0]

def lookup(key):
    kind, _, v = key.partition(':')
    if kind == 'proper':
        return pick(proper.get(norm(v)))
    if kind == 'bayer':
        b, con = v.split()
        return pick([d for d in R if d['con'] == con and (d['bayer'] == b or d['bayer'].startswith(b + '-'))])
    if kind == 'flam':
        f, con = v.split()
        return pick([d for d in R if d['con'] == con and d['flam'] == f])
    return None

def bayer_key(n):
    m = re.match(r"^(?:\d+\s+)?([a-z]+)\s*(\d)?\s+([a-z ]+)$", n)
    if m and m.group(1) in GREEK and m.group(3) in CON:
        return f"bayer:{GREEK[m.group(1)]}{'-'+m.group(2) if m.group(2) else ''} {CON[m.group(3)]}"
    m = re.match(r"^(\d+)\s+([a-z ]+)$", n)
    if m and m.group(2) in CON:
        return f"flam:{m.group(1)} {CON[m.group(2)]}"
    return None

def candidates(sid):
    base = re.split(r'\s*\(', sid)[0]
    alts = re.findall(r'\(([^)]*)\)', sid)
    names = [base]
    for a in alts:
        a = re.sub(r'\b\d{4}[+-]?(\d{4})?\b', '', a).strip(' -+')
        if a and not re.fullmatch(r'[A-Z]{1,4}', a):
            names.append(a)
    # strip roman-numeral planet suffix ("Carver V", "Graham IV")
    out = []
    for n in names:
        out.append(n)
        m = re.match(r"^(.*\S)\s+[IVX]+$", n)
        if m: out.append(m.group(1))
    return out

allproper = list(proper.keys())
res = []
for s in B:
    hit = None
    for n in candidates(s['id']):
        k = norm(n)
        if k in DENY:
            hit = dict(key='proper:' + n, type='name-denied', note=DENY[k]); break
        if k in ALIAS:
            key, t, note = ALIAS[k]; hit = dict(key=key, type=t, note=note); break
        if k in proper:
            hit = dict(key='proper:' + n, type='exact-name', note='IAU/traditional proper name'); break
        bk = bayer_key(k)
        if bk and lookup(bk):
            hit = dict(key=bk, type='exact-name', note='Bayer/Flamsteed designation'); break
    fuzzy = None
    if not hit:
        k = norm(re.split(r'\s*\(', s['id'])[0])
        if len(k) >= 5:
            m = difflib.get_close_matches(k, allproper, n=1, cutoff=0.86)
            if m: fuzzy = m[0]
    e = dict(id=s['id'])
    if hit:
        d = lookup(hit['key']) if hit['type'] != 'name-denied' else lookup(hit['key'])
        e.update(hit)
        if d: e['star_id'] = d['id']
    if fuzzy:
        e['fuzzy'] = fuzzy
    res.append(e)
json.dump(res, open(W + '/bt/bt_names.json', 'w'), indent=0)
import collections
print(collections.Counter(e.get('type', 'none') for e in res))
print('fuzzy:', [(e['id'], e['fuzzy']) for e in res if 'fuzzy' in e])
