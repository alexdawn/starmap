import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import json,sys,numpy as np
E=[e for e in json.load(open(W + "/alien_resolved.json")) if "pos" in e and e["faction"]!="Far Spinward Colonies"]
G=np.array([(-0.0548755604,-0.8734370902,-0.4838350155),(0.4941094279,-0.4448296300,0.7469822445),(-0.8676661490,-0.1980763734,0.4559837762)])
P=np.array([e["pos"] for e in E])@G.T; M=np.array([[e["x"],e["y"]] for e in E]); D=np.linalg.norm(P,axis=1)
rp=np.hypot(P[:,0],P[:,1]); rm=np.hypot(*M.T)
ang_err=np.degrees(np.angle(np.exp(1j*(np.arctan2(M[:,1],M[:,0])-np.arctan2(P[:,1],P[:,0])))))
print("angle error deg: median abs",np.median(abs(ang_err)),"90%",np.percentile(abs(ang_err),90),"n>30deg",(abs(ang_err)>30).sum(),"of",len(E))
for name,r in (("plane dist pc",rp),("3D dist pc",D)):
    k=(D<30)&(rm>0.5)
    print(name,"corr with map radius",np.corrcoef(r[k],rm[k])[0,1].round(3),"ratio median",np.median(rm[k]/r[k]).round(3),"IQR",np.percentile(rm[k]/r[k],[25,75]).round(2))
# ratio vs distance bins
for lo,hi in ((0,5),(5,10),(10,15),(15,20),(20,40),(40,1e4)):
    k=(D>=lo)&(D<hi)&(rm>0.3)
    if k.sum(): print(f"  {lo}-{hi}pc n={k.sum():3} map_r/3Ddist median={np.median(rm[k]/D[k]):.2f}  map_r/planedist={np.median(rm[k]/rp[k]):.2f}")
# best model: map = s * (gx,gy)
for nm,Q in (("plane",P[:,:2]),):
    k=D<20; s=(Q[k]*M[k]).sum()/(Q[k]**2).sum(); r=np.hypot(*(M[k]-s*Q[k]).T)
    print(nm,"scale",s.round(3),"rms",np.sqrt(np.mean(r**2)).round(2),"median",np.median(r).round(2))
# also model: angle from gal l, radius = 3D dist * s
k=D<20; u=P[k,:2]/rp[k,None]; s=np.median(rm[k]/D[k]); pred=u*(s*D[k])[:,None]; r=np.hypot(*(M[k]-pred).T)
print("angle=l, radius=3D dist*%.2f rms"%s,np.sqrt(np.mean(r**2)).round(2),"median",np.median(r).round(2))
far=[(e["name"],e["x"],e["y"],round(d,1)) for e,d in zip(E,D) if d>25]; print("far:",far)
