#!/usr/bin/env python3
"""Resolve Alien RPG star-map entries to AT-HYG stars and test how the printed
2D map relates to real 3D positions."""
import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import math, pickle, re, sys, json
import numpy as np

R = pickle.load(open(W + "/athyg_ids.pkl", "rb"))

GREEK = {"alpha":"Alp","beta":"Bet","gamma":"Gam","delta":"Del","epsilon":"Eps","zeta":"Zet","eta":"Eta",
         "theta":"The","iota":"Iot","kappa":"Kap","lambda":"Lam","mu":"Mu","nu":"Nu","xi":"Xi","omicron":"Omi",
         "pi":"Pi","rho":"Rho","sigma":"Sig","tau":"Tau","upsilon":"Ups","phi":"Phi","chi":"Chi","psi":"Psi","omega":"Ome"}
CON = {"cassiopeiae":"Cas","eridani":"Eri","ceti":"Cet","cygni":"Cyg","persei":"Per","trianguli":"Tri","bootis":"Boo",
       "herculis":"Her","reticuli":"Ret","mensae":"Men","indi":"Ind","tauri":"Tau","caeli":"Cae","hydri":"Hyi",
       "hydrae":"Hya","ophiuchi":"Oph","virginis":"Vir","tucanae":"Tuc","tucannae":"Tuc","phoenicis":"Phe",
       "pavonis":"Pav","serpentis":"Ser","comae berenices":"Com","leporis":"Lep","doradus":"Dor","capricorni":"Cap",
       "aurigae":"Aur","ursae majoris":"UMa","ursa majoris":"UMa","velorum":"Vel","cancri":"Cnc","andromedae":"And",
       "fornacis":"For","piscium":"Psc","draconis":"Dra","pegasi":"Peg","aquilae":"Aql","trianguli australis":"TrA",
       "octanis":"Oct","octantis":"Oct","arae":"Ara","scorpii":"Sco","canum venaticorum":"CVn","lyrae":"Lyr","centauri":"Cen"}

# Odd names -> lookup key
ALIAS = {
    "groombridge 1618":"gl:380","luyten's star":"gl:273","van maanen's star":"gl:35","kapteyn's star":"gl:191",
    "ross 128":"gl:447","barnard's star":"gl:699","lalande 21185":"gl:411","w0359":"gl:406","ross 154":"gl:729",
    "kruger 60":"gl:860","ross 619":"gl:299","groombridge 1830":"gl:451","groombridge 34":"gl:15","lhs-1140":"gl:3053",
    "proxima centuri":"proper:Proxima Centauri","rigel kentaurus a":"proper:Rigil Kentaurus","toliman":"proper:Toliman",
    "52 tau ceti ii":"gl:71","omni ceti":"proper:Mira","kepler 22b":"hip:-","61 cygni a":"gl:820A",
    "8 eta bootis a ii":"bayer:Eta Boo","4 tau bootis":"bayer:Tau Boo","43 beta comae berenices":"bayer:Bet Com",
    "49 delta capricorni":"bayer:Del Cap","mu herculis a iii":"bayer:Mu Her","70 ophiuchi av":"gl:702A",
    "78 nu ceti":"bayer:Nu Cet","96 kappa ceti":"flam:96 Cet","1 tau 1 eridani":"bayer:Tau-1 Eri",
    "psi velorum achilles two-iv":"bayer:Psi Vel","23 psi serpentis":"bayer:Psi Ser","31 tau hya":"flam:31 Hya",
    "82 eridani":"gl:139","268g.cet":"gl:105A","pi mensae b":"bayer:Pi Men","gamma virginis b":"bayer:Gam Vir",
    "zeta 2 reticuli":"bayer:Zet-2 Ret","zeta 1 reticuli":"bayer:Zet-1 Ret","sol":"proper:Sol",
    "alpha bootis":"proper:Arcturus","gl754,1b":"gl:754.1B","gliese 326-3837":"-","heske 337":"-",
    "62 g scorpii a":"-","289 g.hydrae":"-","gl14018":"gl:1018?",
}

def norm(s): return s.strip().lower().replace("ö","o").replace("’","'")

def find(pred):
    return [d for d in R if pred(d)]

def lookup(key):
    kind, _, v = key.partition(":")
    if kind == "gl":
        v = v.rstrip("?")
        base = re.sub(r"[A-Z]+$", "", v)
        c = find(lambda d: d['gl'] == v) or find(lambda d: re.sub(r"[A-Z]+$", "", d['gl']) == base)
    elif kind in ("hd","hip","hr"):
        c = find(lambda d: d[kind] == v)
    elif kind == "proper":
        c = find(lambda d: d['proper'].lower() == v.lower())
    elif kind == "bayer":
        b, con = v.split()
        c = find(lambda d: d['con'] == con and (d['bayer'] == b or d['bayer'].startswith(b + "-")))
    elif kind == "flam":
        f, con = v.split()
        c = find(lambda d: d['con'] == con and d['flam'] == f)
    else:
        return None
    if not c: return None
    c.sort(key=lambda d: (d['gl'][-1:] not in ("A", "") , -float(d.get('hip') or 0) == 0))
    return c[0]

def key_for(name):
    n = norm(name)
    if n in ALIAS: return ALIAS[n]
    m = re.match(r"^(?:gl|gj|nn|gliese)[\s-]*([\d.]+[a-z]*)", n)
    if m: return "gl:" + m.group(1).upper().replace("AB", "A")
    m = re.match(r"^(hd|hip|hr)\s*(\d+)", n)
    if m: return f"{m.group(1)}:{m.group(2)}"
    # optional flamsteed number, greek, constellation
    m = re.match(r"^(?:(\d+)\s+)?([a-z]+)\s+(\d\s+)?([a-z ]+?)(?:\s+[a-z]{1,3})?$", n)
    if m and m.group(2) in GREEK:
        con = CON.get(m.group(4).strip())
        if con: return f"bayer:{GREEK[m.group(2)]} {con}"
    m = re.match(r"^(\d+)\s+([a-z ]+)$", n)
    if m and m.group(2) in CON: return f"flam:{m.group(1)} {CON[m.group(2)]}"
    if re.match(r"^[a-z' ]+$", n): return "proper:" + name.strip()
    return None

entries = []
faction = None
for line in alien_doc_lines():
    line = line.strip()
    if not line: continue
    if line.endswith(":") or line.startswith(("The Union","The Three","The Independent","The United","The Frontier","Origin","Unaffiliated","Far Spinward")):
        faction = line.split("(")[0].rstrip(":").replace("The ", "").strip()
        continue
    m = re.match(r"^(.*?):?\s*\(?\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)", line)
    if not m or faction is None: continue
    head = m.group(1)
    name = re.split(r"\s*\(", head)[0].strip().rstrip(":")
    alias = re.search(r"\(([^)]*)\)", head)
    entries.append(dict(name=name, colony=alias.group(1) if alias else "", x=float(m.group(2)), y=float(m.group(3)), faction=faction))

res = []
for e in entries:
    k = key_for(e["name"])
    d = lookup(k) if k else None
    e["key"] = k
    if d:
        e.update(star=d['proper'] or (f"{d['bayer']} {d['con']}".strip() if d['bayer'] else f"Gl {d['gl']}" if d['gl'] else f"HD {d['hd']}"),
                 gl=d['gl'], hip=d['hip'], hd=d['hd'], dist_pc=float(d['dist']),
                 pos=[float(d['x0']), float(d['y0']), float(d['z0'])], ra=float(d['ra']), dec=float(d['dec']), spect=d['spect'])
    res.append(e)

json.dump(res, open(W + "/alien_resolved.json", "w"), indent=1)
ok = [e for e in res if "pos" in e]
print(f"entries {len(res)}, resolved {len(ok)}")
for e in res:
    if "pos" not in e: print("  UNRESOLVED:", e["name"], "|", e["key"])
