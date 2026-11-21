import { luminosity } from './data';

/** The subset of StarData routing needs (so it can run in a worker). */
export interface RouteData {
  positions: Float32Array;
  absmag: Float32Array;
  systems: { primary: number; members: number[] }[];
}
import type { ClearanceScale, RoutePreference } from './settings';

export interface RouteOptions {
  maxJump: number; // pc, longest single jump
  clearance: number; // pc, base clearance: a jump may not pass closer than this to any other system
  scale: ClearanceScale; // how clearance grows with a system's mass
  prefer: RoutePreference;
}

/** Rough main-sequence mass (M☉) from luminosity, L ∝ M^3.5. Giants come out heavy, which suits the trope. */
export function starMass(absmag: number): number {
  return Math.min(30, Math.max(0.08, Math.pow(luminosity(absmag), 1 / 3.5)));
}

/** Clearance radius (pc) around each system: base × mass (or √mass), mass summed over members. */
export function systemClearances(data: RouteData, base: number, scale: ClearanceScale): Float32Array {
  const out = new Float32Array(data.systems.length);
  data.systems.forEach((sys, s) => {
    if (scale === 'none') { out[s] = base; return; }
    let m = 0;
    for (const i of sys.members) m += starMass(data.absmag[i]);
    out[s] = base * Math.min(10, scale === 'mass' ? m : Math.sqrt(m));
  });
  return out;
}

export interface Route {
  systems: number[]; // system indices, start..end
  legs: number[]; // pc, legs[i] = systems[i] -> systems[i+1]
  total: number;
}

export type RouteOutcome = { ok: true; route: Route } | { ok: false; reason: string };

const JUMP_COST = 1e6; // "fewest jumps" = jumps first, distance as the tie-break
const MAX_EXPANSIONS = 400_000;
const TIME_LIMIT_MS = 1500; // keep the UI responsive when a destination is unreachable

class MinHeap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size() { return this.vals.length; }
  push(val: number, key: number): void {
    const k = this.keys, v = this.vals;
    let i = v.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop(): number {
    const k = this.keys, v = this.vals;
    const top = v[0];
    const lk = k.pop()!, lv = v.pop()!;
    const n = v.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

/**
 * A* over all star systems (faint ones included, whatever is drawn). Edges join systems at most
 * `maxJump` apart whose straight jump keeps clear of every other system's clearance radius — the
 * "don't jump through a gravity well" trope. Bright, massive stars have bigger wells, so routes
 * tend to stop at them rather than pass by.
 */
export function findRoute(data: RouteData, from: number, to: number, opt: RouteOptions): RouteOutcome {
  if (from === to || from < 0 || to < 0 || from >= data.systems.length || to >= data.systems.length) {
    if (from !== to) return { ok: false, reason: 'Unknown start or destination.' };
  }
  if (from === to) return { ok: false, reason: 'Start and destination are the same system.' };
  const ns = data.systems.length;
  const px = new Float32Array(ns), py = new Float32Array(ns), pz = new Float32Array(ns);
  const J = opt.maxJump;
  const clr = systemClearances(data, opt.clearance, opt.scale);
  // Cap every well below half a jump: big stars still block jumps that pass close by (so routes
  // stop at them), but can't wall off their whole neighbourhood. This also keeps the grid at J.
  const cCap = 0.45 * J;
  let cMax = 0;
  for (let s = 0; s < ns; s++) {
    if (clr[s] > cCap) clr[s] = cCap;
    if (clr[s] > cMax) cMax = clr[s];
  }
  // Any obstacle whose well touches a jump lies within J/2 + cMax of one of its ends, and every
  // neighbour lies within J, so with this cell size the ±1 cells around u and v cover both.
  const G = Math.max(J, J / 2 + cMax);

  // Numeric cell keys (much faster than strings with ~300k systems). Cells are ≥ 0.5 pc and the
  // data spans ±100 pc, so offsets of 1024 per axis keep every key positive and unique.
  const cells = new Map<number, number[]>();
  const cellKey = (x: number, y: number, z: number) => ((x + 1024) * 2048 + (y + 1024)) * 2048 + (z + 1024);
  data.systems.forEach((sys, s) => {
    const i = sys.primary;
    px[s] = data.positions[i * 3]; py[s] = data.positions[i * 3 + 1]; pz[s] = data.positions[i * 3 + 2];
    const k = cellKey(Math.floor(px[s] / G), Math.floor(py[s] / G), Math.floor(pz[s] / G));
    let list = cells.get(k);
    if (!list) cells.set(k, (list = []));
    list.push(s);
  });

  const dist = (a: number, b: number) => Math.hypot(px[a] - px[b], py[a] - py[b], pz[a] - pz[b]);

  /** Distance from point w to segment a-b. */
  const segDist = (a: number, b: number, w: number) => {
    const abx = px[b] - px[a], aby = py[b] - py[a], abz = pz[b] - pz[a];
    const awx = px[w] - px[a], awy = py[w] - py[a], awz = pz[w] - pz[a];
    const len2 = abx * abx + aby * aby + abz * abz;
    const t = len2 > 0 ? Math.max(0, Math.min(1, (awx * abx + awy * aby + awz * abz) / len2)) : 0;
    return Math.hypot(awx - abx * t, awy - aby * t, awz - abz * t);
  };

  // Two reusable buffers: one for u's neighbourhood, one for v's (avoids ~1M array allocations).
  const bufU: number[] = [], bufV: number[] = [];
  const nearby = (s: number, out: number[]): number[] => {
    const cx = Math.floor(px[s] / G), cy = Math.floor(py[s] / G), cz = Math.floor(pz[s] / G);
    out.length = 0;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const list = cells.get(cellKey(cx + dx, cy + dy, cz + dz));
          if (list) for (const t of list) if (t !== s) out.push(t);
        }
    return out;
  };

  const edgeCost = (d: number) => (opt.prefer === 'jumps' ? JUMP_COST + d : d);
  const heuristic = (s: number) => {
    const d = dist(s, to);
    return opt.prefer === 'jumps' ? Math.ceil(d / J - 1e-9) * JUMP_COST + d : d;
  };

  const g = new Float64Array(ns).fill(Infinity);
  const prev = new Int32Array(ns).fill(-1);
  const closed = new Uint8Array(ns);
  const open = new MinHeap();
  g[from] = 0;
  open.push(from, heuristic(from));
  let expansions = 0;
  const deadline = performance.now() + TIME_LIMIT_MS;

  while (open.size) {
    const u = open.pop();
    if (closed[u]) continue;
    if (u === to) break;
    closed[u] = 1;
    if (++expansions > MAX_EXPANSIONS || ((expansions & 1023) === 0 && performance.now() > deadline)) {
      return { ok: false, reason: 'Search gave up (no route found quickly). The destination may be unreachable with these jump settings — try a longer jump or smaller clearance.' };
    }

    const cand = nearby(u, bufU);
    for (const v of cand) {
      if (closed[v]) continue;
      const d = dist(u, v);
      if (d > J) continue;
      const cost = g[u] + edgeCost(d);
      if (cost >= g[v]) continue;
      let clear = true;
      if (cMax > 0) {
        // Check u's neighbourhood (already gathered) first; v's only if still clear.
        for (const w of cand) {
          if (w !== v && segDist(u, v, w) < clr[w]) { clear = false; break; }
        }
        if (clear) {
          for (const w of nearby(v, bufV)) {
            if (w !== u && segDist(u, v, w) < clr[w]) { clear = false; break; }
          }
        }
      }
      if (!clear) continue;
      g[v] = cost;
      prev[v] = u;
      open.push(v, cost + heuristic(v));
    }
  }

  if (!Number.isFinite(g[to])) {
    return { ok: false, reason: `No route with jumps ≤ ${J} pc that stay clear of other stars' wells. Try a longer jump or smaller clearance.` };
  }
  const systems: number[] = [];
  for (let s = to; s !== -1; s = prev[s]) systems.push(s);
  systems.reverse();
  const legs = systems.slice(1).map((s, i) => dist(systems[i], s));
  return { ok: true, route: { systems, legs, total: legs.reduce((a, b) => a + b, 0) } };
}
