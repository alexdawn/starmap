"""Map real 3D positions to star indices/names in the app's public/data/stars.{bin,json}."""
import sys as _sys; from pathlib import Path as _P; _sys.path.insert(0, str(_P(__file__).resolve().parent))
from paths import *  # noqa: F401,F403  (ROOT, W, DATA, LORE_OUT, ALIEN_DOC, alien_doc_lines)
import json, struct
import numpy as np

ROOT = str(_P(__file__).resolve().parents[2] / "public" / "data") + "/"
G = np.array([(-0.0548755604, -0.8734370902, -0.4838350155),
              (0.4941094279, -0.4448296300, 0.7469822445),
              (-0.8676661490, -0.1980763734, 0.4559837762)])


class Stars:
    def __init__(self):
        buf = open(ROOT + "stars.bin", "rb").read()
        assert buf[:4] == b"STR2"
        n, nn, _ = struct.unpack_from("<III", buf, 4)
        self.n, self.nNamed = n, nn
        self.pos = np.frombuffer(buf, "<f4", 3 * n, 16).reshape(n, 3).astype(np.float64)
        off = 16 + 12 * n
        off = (off + 7) & ~7; off += 2 * n          # absmag
        off += 4 * n                                # rgb + kind (contiguous)
        off = (off + 7) & ~7
        self.gaia = np.frombuffer(buf, "<u8", n - nn, off)
        meta = json.load(open(ROOT + "stars.json"))
        self.names = meta["names"]
        self.system = np.arange(n)
        self.sysname = {}
        for k, (nm, prim, members) in enumerate(meta["systems"]):
            for m in members: self.system[m] = n + k   # unique system ids
            self.sysname[n + k] = (nm, prim, members)
        self.byname = {}
        for i, nm in enumerate(self.names):
            self.byname.setdefault(nm.lower(), i)
        for sid, (nm, prim, members) in self.sysname.items():
            if nm: self.byname.setdefault(nm.lower(), prim)

    def name(self, i):
        return self.names[i] if i < self.nNamed else f"Gaia DR3 {self.gaia[i - self.nNamed]}"

    def nearest(self, eq_pos):
        g = np.array(eq_pos) @ G.T
        three = np.array([g[0], g[2], -g[1]])
        d = np.linalg.norm(self.pos - three, axis=1)
        i = int(np.argmin(d))
        return i, float(d[i])

    def heading(self, i):
        """A name that findStar() resolves to i's system."""
        sid = self.system[i]
        cands = []
        if sid in self.sysname and self.sysname[sid][0]: cands.append(self.sysname[sid][0])
        cands.append(self.name(i))
        if sid in self.sysname: cands += [self.name(m) for m in self.sysname[sid][2]]
        for c in cands:
            if c.startswith("Gaia DR3"): return c
            j = self.byname.get(c.lower())
            if j is not None and self.system[j] == sid: return c
        return None
