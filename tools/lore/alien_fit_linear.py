import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import json,sys,math,numpy as np
E=[e for e in json.load(open(W + "/alien_resolved.json")) if "pos" in e and e["faction"]!="Far Spinward Colonies"]
G=np.array([(-0.0548755604,-0.8734370902,-0.4838350155),(0.4941094279,-0.4448296300,0.7469822445),(-0.8676661490,-0.1980763734,0.4559837762)])
P=np.array([e["pos"] for e in E]); M=np.array([[e["x"],e["y"]] for e in E]); D=np.array([e["dist_pc"] for e in E])
print("n",len(E),"dist pc median",np.median(D),"max",D.max())
def fit(P,M):
    A,*_=np.linalg.lstsq(P,M,rcond=None); r=M-P@A; return A,np.sqrt((r**2).sum(1)),r
rng=np.random.default_rng(1)
for lim in (10,20,30,60,1e9):
    k=D<lim
    if k.sum()<6: continue
    A,res,_=fit(P[k],M[k])
    base=np.median([np.sqrt(np.mean(fit(P[k],M[k][rng.permutation(k.sum())])[1]**2)) for _ in range(200)])
    spread=np.sqrt(np.mean(((M[k]-M[k].mean(0))**2).sum(1)))
    print(f"<{lim}pc n={k.sum()} rms={np.sqrt(np.mean(res**2)):.2f} shuffled={base:.2f} map spread={spread:.2f}")
# angle test: map polar angle vs RA / galactic longitude, map radius vs distance
ang=np.degrees(np.arctan2(M[:,1],M[:,0])); rad=np.hypot(*M.T)
gal=P@G.T; l=np.degrees(np.arctan2(gal[:,1],gal[:,0])); b=np.degrees(np.arcsin(gal[:,2]/np.linalg.norm(gal,axis=1)))
ra=np.array([e["ra"]*15 for e in E]); dec=np.array([e["dec"] for e in E])
def circ_corr(a,b):
    best=(0,0,1)
    for s in (1,-1):
        d=np.radians(a-s*b); R=abs(np.mean(np.exp(1j*d))); off=np.degrees(np.angle(np.mean(np.exp(1j*d))))
        best=max(best,(R,off,s))
    return best
print("radius vs dist corr",np.corrcoef(rad,D)[0,1],"radius vs log dist",np.corrcoef(rad,np.log(D))[0,1])
print("angle vs RA (R,offset,sign)",circ_corr(ang,ra)); print("angle vs gal l",circ_corr(ang,l))
print("y vs dec corr",np.corrcoef(M[:,1],dec)[0,1],"y vs gal b",np.corrcoef(M[:,1],b)[0,1],"x vs RA",np.corrcoef(M[:,0],np.cos(np.radians(ra)))[0,1])
# Plot data for eyeballing
k=D<20; A,res,r=fit(P[k],M[k])
print("A (eq pc->map)",A.T.round(3))
for e,rr in sorted(zip([e for e,kk in zip(E,k) if kk],res),key=lambda t:-t[1])[:12]: print(f"  worst {e['name']:22} map=({e['x']},{e['y']}) d={e['dist_pc']:.1f}pc resid={rr:.1f}")
