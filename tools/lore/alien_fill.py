import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import json,sys,csv,gzip,numpy as np
K=0.96
G=np.array([(-0.0548755604,-0.8734370902,-0.4838350155),(0.4941094279,-0.4448296300,0.7469822445),(-0.8676661490,-0.1980763734,0.4559837762)])
E=json.load(open(W + "/alien_resolved.json"))
def gal(p): return np.array(p)@G.T
def l_of(x,y): return np.degrees(np.arctan2(y,x))
# classify resolved matches
for e in E:
    if "pos" in e:
        g=gal(e["pos"]); d=e["dist_pc"]; rm=np.hypot(e["x"],e["y"])
        e["ang_err"]=float(abs((l_of(e["x"],e["y"])-l_of(g[0],g[1])+180)%360-180)) if rm>0.3 else 0.0
        e["r_err"]=float(rm/K-d)
        e["status"]="match" if (e["ang_err"]<20 or rm<1.5) and abs(e["r_err"])<max(3,0.25*d) else "mismatch"
    else: e["status"]="unresolved"
for e in E:
    if e["status"]=="mismatch" and not (e["key"] or "").startswith(("gl:","hd:","hip:")) and e["dist_pc"]<95: e["status"]="match-misplaced"
bad=[e for e in E if e["status"] in ("mismatch","unresolved") and not e["name"] in ("Rimward","Spinward","Trailward","GL")]
print("match-misplaced",sum(e["status"]=="match-misplaced" for e in E),"match",sum(e["status"]=="match" for e in E),"mismatch",sum(e["status"]=="mismatch" for e in E),"unresolved",sum(e["status"]=="unresolved" for e in E))
for e in E:
    if e["status"]=="mismatch": print(f"  MISMATCH {e['name']:24} -> {e['star']} d={e['dist_pc']:.1f}pc map_r/K={np.hypot(e['x'],e['y'])/K:.1f} angerr={e['ang_err']:.0f}")
# load map catalog
usedpos=np.array([e["pos"] for e in E if e["status"].startswith("match")])
cat=[]
with gzip.open(DATA + "/merged/merged_100pc.csv.gz","rt") as f:
    for d in csv.DictReader(f):
        try: dist=float(d["dist"])
        except: continue
        if dist>60 or dist<0.01: continue
        cat.append((d["proper"] or (f"{d['bayer']} {d['con']}" if d['bayer'] else f"{d['flam']} {d['con']}" if d['flam'] else f"Gl {d['gl']}" if d['gl'] else f"HD {d['hd']}" if d['hd'] else f"HIP {d['hip']}" if d['hip'] else f"Gaia DR3 {d['gaia']}"),
                    d["hip"] or d["gl"], d["spect"], dist, float(d["x0"]), float(d["y0"]), float(d["z0"]), d["absmag"]))
pos=np.array([c[4:7] for c in cat]); g=pos@G.T; dist=np.array([c[3] for c in cat]); L=np.degrees(np.arctan2(g[:,1],g[:,0])); B=np.degrees(np.arcsin(g[:,2]/dist))
spec=np.array([(c[2] or "?")[:1] for c in cat]); named=np.array([not c[0].startswith("Gaia") for c in cat])
taken=[]; out=[]
for e in sorted(bad,key=lambda e:np.hypot(e["x"],e["y"])):
    r=np.hypot(e["x"],e["y"])/K; l=l_of(e["x"],e["y"])
    dl=np.abs((L-l+180)%360-180)*np.radians(1)*max(r,1)   # arc distance in pc
    cost=np.hypot(dist-r,dl)
    pref=np.where(np.isin(spec,list("FGK")),0,np.where(np.isin(spec,list("M")),0.7,1.2))+np.where(named,0,0.5)
    score=cost+pref
    order=np.argsort(score)
    pick=next(i for i in order if all(np.linalg.norm(pos[i]-t)>0.2 for t in taken) and np.min(np.linalg.norm(usedpos-pos[i],axis=1))>0.2)
    taken.append(pos[pick])
    c=cat[pick]
    out.append(dict(alien=e["name"],colony=e["colony"],faction=e["faction"],map=(e["x"],e["y"]),target_pc=round(r,1),target_l=round(l,1),
                    fill=c[0],spect=c[2],dist_pc=round(c[3],2),gal_l=round(float(L[pick]),1),gal_b=round(float(B[pick]),1),miss_pc=round(float(cost[pick]),2),reason=e["status"],pos=[float(v) for v in pos[pick]]))
json.dump(out,open(W + "/alien_fill.json","w"),indent=1)
with open(W + "/alien_fill.csv","w",newline="") as f:
    w=csv.DictWriter(f,fieldnames=list(out[0])); w.writeheader(); [w.writerow(o) for o in out]
print(len(out),"fills; miss_pc median",np.median([o["miss_pc"] for o in out]),"max",max(o["miss_pc"] for o in out))
for o in out[:60]: print(f"  {o['alien']:22} {o['colony'][:28]:28} -> {o['fill']:24} {o['spect'][:6]:6} {o['dist_pc']:5}pc miss {o['miss_pc']}")

json.dump(E,open(W + "/alien_resolved.json","w"),indent=1)
