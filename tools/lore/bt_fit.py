"""Fit BT (x,y) [ly] against real 3D positions [pc] of name-matched stars.
Writes data/lore/bt/fit_results.json + printed summary"""
import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import sys, json, pickle, math
import numpy as np
LY = 3.26156
R = {d['id']: d for d in pickle.load(open(W + '/athyg_ids.pkl', 'rb'))}
B = {s['id']: s for s in json.load(open(W + '/bt/bt_raw.json'))['systems']}
N = json.load(open(W + '/bt/bt_names.json'))
rng = np.random.default_rng(42)

EXCLUDE = {'Alphard (MH)'}  # duplicate use of a name already matched (Alphard (FWL))
pts = []
for e in N:
    if e.get('type') in ('exact-name', 'sarna-stated') and 'star_id' in e and e['id'] not in EXCLUDE and e['id'] != 'Terra':
        d = R[e['star_id']]; s = B[e['id']]
        pts.append((e['id'], s['x'], s['y'], float(d['x0']), float(d['y0']), float(d['z0'])))
names = [p[0] for p in pts]
Y = np.array([[p[1], p[2]] for p in pts])          # BT ly
X = np.array([[p[3], p[4], p[5]] for p in pts])    # real pc, equatorial
rbt = np.hypot(Y[:, 0], Y[:, 1]); rre = np.linalg.norm(X, axis=1) * LY

def fit_lin(X, Y, affine=False):
    A = np.hstack([X, np.ones((len(X), 1))]) if affine else X
    M, *_ = np.linalg.lstsq(A, Y, rcond=None)
    return M, A @ M

def rms(r): return float(np.sqrt(np.mean(np.sum(r ** 2, axis=1))))

def loo(X, Y, affine=False):
    res = []
    for i in range(len(X)):
        m = np.ones(len(X), bool); m[i] = False
        M, _ = fit_lin(X[m], Y[m], affine)
        A = np.append(X[i], 1) if affine else X[i]
        res.append(Y[i] - A @ M)
    return rms(np.array(res))

def procrustes(X, Y):
    """Best Y ~ s * (first two rows of rotation R) @ X (orthographic projection + scale, reflection allowed)."""
    # solve via SVD of cross-covariance with Y padded to 3D: find orthonormal 2x3 P and s
    C = Y.T @ X                     # 2x3
    U, sv, Vt = np.linalg.svd(C, full_matrices=False)
    P = U @ Vt                      # 2x3 with orthonormal rows
    s = sv.sum() / np.sum((X @ P.T) ** 2)
    pred = s * X @ P.T
    return P, s, pred

def axis_info(M):
    """Collapsed (line-of-sight) axis of a 2x3 linear map and its singular values."""
    M = np.asarray(M)[:3].T if np.asarray(M).shape == (3, 2) else np.asarray(M)
    n = np.cross(M[0], M[1]); n /= np.linalg.norm(n)
    if n[2] < 0: n = -n
    ra = math.degrees(math.atan2(n[1], n[0])) % 360; dec = math.degrees(math.asin(n[2]))
    # galactic (J2000) rotation matrix
    G = np.array([[-0.0548755604, -0.8734370902, -0.4838350155],
                  [0.4941094279, -0.4448296300, 0.7469822445],
                  [-0.8676661490, -0.1980763734, 0.4559837762]])
    g = G @ n
    l = math.degrees(math.atan2(g[1], g[0])) % 360; b = math.degrees(math.asin(g[2]))
    sv = np.linalg.svd(M, compute_uv=False)
    return dict(ra=ra, dec=dec, l=l, b=b, sv_ly_per_pc=sv.tolist(), sv_ly_per_ly=(sv / LY).tolist())

def shuffle_baseline(X, Y, kind, n=2000):
    out = []
    for _ in range(n):
        Xs = X[rng.permutation(len(X))]
        if kind == 'lin': out.append(rms(Y - fit_lin(Xs, Y)[1]))
        elif kind == 'proc': out.append(rms(Y - procrustes(Xs, Y)[2]))
    return np.array(out)

def radial_shuffle(rb, rr, n=2000):
    return np.array([np.median(np.abs(np.log(rb / rr[rng.permutation(len(rr))]))) for _ in range(n)])

# fixed projections: equatorial XY, galactic plane, ecliptic, with best 2D rotation/reflection, scale 1 ly/ly
G = np.array([[-0.0548755604, -0.8734370902, -0.4838350155],
              [0.4941094279, -0.4448296300, 0.7469822445],
              [-0.8676661490, -0.1980763734, 0.4559837762]])
eps = math.radians(23.4393)
E = np.array([[1, 0, 0], [0, math.cos(eps), math.sin(eps)], [0, -math.sin(eps), math.cos(eps)]])
FIXED = {'equatorial (x0,y0)': np.eye(3), 'galactic plane (l,b)': G, 'ecliptic plane': E}

def fixed_fit(X, Y, T):
    Z = (X @ T.T)[:, :2] * LY
    best = None
    for refl in (1, -1):
        Zr = Z * np.array([1, refl])
        C = Y.T @ Zr; U, _, Vt = np.linalg.svd(C); Rm = U @ Vt
        if np.linalg.det(Rm) < 0: continue
        r = rms(Y - Zr @ Rm.T)
        if best is None or r < best: best = r
    return best

out = dict(n_total=len(pts), subsets={})
print(f"matched points used in fit: {len(pts)}")
for cut in (30, 60, 100, 200, 400, 1e9):
    m = rbt <= cut
    if m.sum() < 6: continue
    Xs, Ys = X[m], Y[m]
    M, pred = fit_lin(Xs, Ys)
    r_lin = rms(Ys - pred)
    r_loo = loo(Xs, Ys) if m.sum() < 400 else None
    P, s, ppred = procrustes(Xs, Ys)
    r_pro = rms(Ys - ppred)
    sb = shuffle_baseline(Xs, Ys, 'lin', 1000)
    sp = shuffle_baseline(Xs, Ys, 'proc', 1000)
    rr = np.median(np.abs(np.log(rbt[m] / rre[m])))
    rs = radial_shuffle(rbt[m], rre[m], 1000)
    fx = {k: fixed_fit(Xs, Ys, T) for k, T in FIXED.items()}
    rec = dict(cut_ly=cut, n=int(m.sum()), rms_bt_radius=float(np.sqrt(np.mean(rbt[m] ** 2))),
               linear=dict(rms=r_lin, loo_rms=r_loo, M=M.T.tolist(), axis=axis_info(M.T),
                           shuffle_median=float(np.median(sb)), shuffle_p05=float(np.percentile(sb, 5)),
                           p_value=float((np.sum(sb <= r_lin) + 1) / (len(sb) + 1))),
               ortho=dict(rms=r_pro, scale_ly_per_pc=float(s), scale_ly_per_ly=float(s / LY), axis=axis_info(P),
                          shuffle_median=float(np.median(sp)), p_value=float((np.sum(sp <= r_pro) + 1) / (len(sp) + 1))),
               radial=dict(median_abs_log_ratio=float(rr), shuffle_median=float(np.median(rs)),
                           p_value=float((np.sum(rs <= rr) + 1) / (len(rs) + 1)),
                           frac_within_20pct=float(np.mean(np.abs(rbt[m] / rre[m] - 1) < 0.2)),
                           corr=float(np.corrcoef(rbt[m], rre[m])[0, 1])),
               fixed=fx)
    out['subsets'][str(int(min(cut, 99999)))] = rec
    L = rec['linear']; O = rec['ortho']; Rd = rec['radial']
    print(f"\n<= {cut:g} ly: n={m.sum()}  rms BT radius {rec['rms_bt_radius']:.1f}")
    print(f"  linear 2x3: rms {r_lin:.1f} ly, LOO {r_loo if r_loo is None else round(r_loo,1)}, shuffle median {L['shuffle_median']:.1f} (p={L['p_value']:.3f}); sv ly/ly {np.round(L['axis']['sv_ly_per_ly'],2)}, axis RA {L['axis']['ra']:.0f} Dec {L['axis']['dec']:.0f}, l {L['axis']['l']:.0f} b {L['axis']['b']:.0f}")
    print(f"  ortho+scale: rms {r_pro:.1f}, scale {O['scale_ly_per_ly']:.2f} ly/ly, shuffle {O['shuffle_median']:.1f} (p={O['p_value']:.3f}), axis RA {O['axis']['ra']:.0f} Dec {O['axis']['dec']:.0f} l {O['axis']['l']:.0f} b {O['axis']['b']:.0f}")
    print(f"  radial: median |ln(rBT/rReal)| {rr:.2f} vs shuffle {Rd['shuffle_median']:.2f} (p={Rd['p_value']:.3f}); within 20%: {Rd['frac_within_20pct']:.0%}; corr {Rd['corr']:.2f}")
    print("  fixed planes:", {k: round(v, 1) for k, v in fx.items()})

# per-point residuals from the <=60 ly linear fit and the global ortho fit; also individual angle check
m60 = rbt <= 60
M60, _ = fit_lin(X[m60], Y[m60])
res60 = Y - X @ M60
Pg, sg, pg = procrustes(X[m60], Y[m60])
per = {}
for i, n in enumerate(names):
    per[n] = dict(bt_r=float(rbt[i]), real_r_ly=float(rre[i]), resid_lin60=float(np.hypot(*res60[i])),
                  pred_lin60=(X[i] @ M60).tolist(), radial_ratio=float(rbt[i] / rre[i]))
out['per_point'] = per
out['M60'] = M60.T.tolist()
# robust: iteratively drop worst point (<=60 ly) to see if a core subset fits
idx = list(np.where(m60)[0]); trail = []
while len(idx) > 7:
    M, pred = fit_lin(X[idx], Y[idx]); r = np.hypot(*(Y[idx] - pred).T)
    trail.append((len(idx), rms(Y[idx] - pred), names[idx[int(np.argmax(r))]], float(r.max())))
    idx.pop(int(np.argmax(r)))
out['drop_worst_60'] = trail
print("\ndrop-worst trail (<=60 ly):")
for t in trail: print(f"  n={t[0]:2d} rms={t[1]:6.1f} worst={t[2]} ({t[3]:.1f})")
print("\nper-point (<=60 ly):")
for i in np.where(m60)[0]:
    n = names[i]; p = per[n]
    print(f"  {n[:24]:24s} BT r {p['bt_r']:5.1f} real {p['real_r_ly']:6.1f}  resid {p['resid_lin60']:5.1f}")
json.dump(out, open(W + '/bt/fit_results.json', 'w'), indent=1)

# ---- Polar (RA-as-bearing) test: BT bearing vs right ascension -------------------------
ra = np.degrees(np.arctan2(X[:, 1], X[:, 0])) % 360
dec = np.degrees(np.arcsin(X[:, 2] / np.linalg.norm(X, axis=1)))
ang = np.degrees(np.arctan2(Y[:, 1], Y[:, 0])) % 360
def wrap(a): return (a + 180) % 360 - 180
# best offset for both senses
best = None
for sign in (1, -1):
    for phi in np.arange(0, 360, 0.5):
        d = wrap(ang - (sign * ra + phi))
        score = np.median(np.abs(d))
        if best is None or score < best[0]: best = (score, sign, phi)
_, sign, phi = best
dang = wrap(ang - (sign * ra + phi))
print(f"\nPOLAR: BT bearing = {sign:+d}*RA + {phi:.1f} deg; median |dev| {best[0]:.2f} deg")
pol = dict(sign=int(sign), phi=float(phi), median_abs_dev=float(best[0]), bins={})
for lo, hi in ((0, 30), (30, 60), (60, 100), (100, 200), (200, 400), (400, 1e9)):
    m = (rbt > lo) & (rbt <= hi)
    if not m.any(): continue
    w5 = float(np.mean(np.abs(dang[m]) < 5)); w2 = float(np.mean(np.abs(dang[m]) < 2))
    # radius model: compare r_bt to r_real and r_real*cos(dec)
    lr = np.log(rbt[m] / rre[m]); lp = np.log(rbt[m] / (rre[m] * np.cos(np.radians(dec[m]))))
    pol['bins'][f"{lo}-{hi if hi < 1e9 else 'max'}"] = dict(n=int(m.sum()), frac_within_2deg=w2, frac_within_5deg=w5,
        random_expect_5deg=10 / 360, median_ln_rbt_over_r=float(np.median(lr)), mad_ln_r=float(np.median(np.abs(lr - np.median(lr)))),
        median_ln_rbt_over_rcosdec=float(np.median(lp)), mad_ln_rcosdec=float(np.median(np.abs(lp - np.median(lp)))))
    b = pol['bins'][f"{lo}-{hi if hi < 1e9 else 'max'}"]
    print(f"  BT r {lo}-{hi:g}: n={m.sum():3d}  within 2deg {w2:.0%}, 5deg {w5:.0%} (random 2.8%); "
          f"r_bt/r_real median {math.exp(b['median_ln_rbt_over_r']):.2f} (MAD ln {b['mad_ln_r']:.2f}); "
          f"r_bt/(r cos dec) {math.exp(b['median_ln_rbt_over_rcosdec']):.2f} (MAD ln {b['mad_ln_rcosdec']:.2f})")
outl = [(names[i], float(dang[i])) for i in np.argsort(-np.abs(dang)) if abs(dang[i]) >= 5]
print("  bearing outliers (>=5 deg):", [(n, round(d)) for n, d in outl])
pol['outliers'] = outl
# polar-model residual: BT predicted with bearing from RA and radius = true distance
pred_pol = np.c_[rre * np.cos(np.radians(sign * ra + phi)), rre * np.sin(np.radians(sign * ra + phi))]
for cut in (30, 60, 100):
    m = rbt <= cut
    r_true = rms(Y[m] - pred_pol[m])
    sh = []
    for _ in range(1000):
        p = rng.permutation(m.sum()); sh.append(rms(Y[m] - pred_pol[m][p]))
    pol[f'rms_polar_truedist_{cut}'] = r_true; pol[f'rms_polar_shuffle_{cut}'] = float(np.median(sh))
    print(f"  polar model (bearing=RA, radius=true dist) <= {cut} ly: rms {r_true:.1f} ly vs shuffle {np.median(sh):.1f}")
# radial log-log slope
m = rbt <= 400
k, c = np.polyfit(np.log(rre[m]), np.log(rbt[m]), 1)
pol['loglog_slope_le400'] = [float(k), float(c)]
print(f"  log r_bt = {k:.2f} log r_real + {c:.2f} (BT r <= 400)")
for i, n in enumerate(names):
    per[n].update(bearing_dev=float(dang[i]), ra=float(ra[i]), dec=float(dec[i]),
                  resid_polar=float(np.hypot(*(Y[i] - pred_pol[i]))))
out['polar'] = pol; out['per_point'] = per
json.dump(out, open(W + '/bt/fit_results.json', 'w'), indent=1)
