import * as THREE from 'three';
import { MarchingCubes } from 'three/addons/objects/MarchingCubes.js';
import type { StarData } from './data';
import type { LorePack } from './lore';

/**
 * Faction territory as a power diagram (weighted Voronoi): each claimed system s has a reach
 * r = baseReach × influence. A point p belongs to the faction whose site minimises |p − s|² − r²,
 * among sites with |p − s| ≤ r; beyond every reach it is unclaimed. Borders between factions are
 * flat planes, and higher influence pushes them outward. Systems named in the lore always keep
 * their own faction.
 */
export interface Territory {
  factions: { name: string; color: THREE.Color }[];
  sites: { pos: THREE.Vector3; r2: number; faction: number; system: number }[];
  maxReach: number;
  /** Faction index per star, −1 if unclaimed. */
  ownerOfStar: Int16Array;
}

export function buildTerritory(data: StarData, pack: LorePack | null, baseReach: number): Territory | null {
  if (!pack) return null;
  const keys = [...pack.factions.keys()];
  const factions = keys.map((k) => ({ name: pack.factions.get(k)!.name, color: new THREE.Color(pack.factions.get(k)!.color) }));
  const sites: Territory['sites'] = [];
  for (const e of pack.entries.values()) {
    if (!e.faction) continue;
    const f = keys.indexOf(e.faction);
    const i = data.systems[e.system].primary;
    const r = baseReach * e.influence;
    sites.push({ pos: new THREE.Vector3(data.positions[i * 3], data.positions[i * 3 + 1], data.positions[i * 3 + 2]), r2: r * r, faction: f, system: e.system });
  }
  if (!sites.length) return null;
  const maxReach = Math.sqrt(Math.max(...sites.map((s) => s.r2)));

  // Owner per star via a site grid (cell = max reach, so ±1 cells cover every site in range).
  const cell = maxReach;
  const grid = new Map<number, number[]>();
  const key = (x: number, y: number, z: number) => ((x + 1024) * 2048 + (y + 1024)) * 2048 + (z + 1024);
  sites.forEach((s, k) => {
    const g = key(Math.floor(s.pos.x / cell), Math.floor(s.pos.y / cell), Math.floor(s.pos.z / cell));
    let list = grid.get(g);
    if (!list) grid.set(g, (list = []));
    list.push(k);
  });
  const ownerOfStar = new Int16Array(data.count).fill(-1);
  const p = data.positions;
  for (let i = 0; i < data.count; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
    let best = Infinity, owner = -1;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const list = grid.get(key(cx + dx, cy + dy, cz + dz));
          if (!list) continue;
          for (const k of list) {
            const s = sites[k];
            const d2 = (x - s.pos.x) ** 2 + (y - s.pos.y) ** 2 + (z - s.pos.z) ** 2;
            if (d2 > s.r2) continue;
            const score = d2 - s.r2;
            if (score < best) { best = score; owner = s.faction; }
          }
        }
    ownerOfStar[i] = owner;
  }
  // Explicit lore wins for the claimed systems themselves.
  for (const s of sites) for (const i of data.systems[s.system].members) ownerOfStar[i] = s.faction;
  return { factions, sites, maxReach, ownerOfStar };
}

/** Per-star RGBA (alpha = owned) for tinting stars and markers. */
export function ownerColors(data: StarData, t: Territory | null): Float32Array {
  const out = new Float32Array(data.count * 4);
  if (!t) return out;
  for (let i = 0; i < data.count; i++) {
    const f = t.ownerOfStar[i];
    if (f < 0) continue;
    const c = t.factions[f].color;
    out.set([c.r, c.g, c.b, 1], i * 4);
  }
  return out;
}

// ------------------------------------------------------------------ (ii) compass-disk slice

export const MAX_DISK_SITES = 64;

export const diskTerritoryGlsl = /* glsl */ `
uniform vec4 uSites[${MAX_DISK_SITES}];   // xyz world position, w = reach²
uniform vec4 uSiteInfo[${MAX_DISK_SITES}]; // rgb faction colour, a = faction index
uniform int uSiteCount;
uniform float uTerritory;

// Returns faction colour in rgb, and in a: 0 unclaimed, 1 claimed, 2 border.
vec4 territoryAt(vec3 p) {
  if (uTerritory < 0.5 || uSiteCount == 0) return vec4(0.0);
  float best = 1e9; int bi = -1;
  for (int i = 0; i < ${MAX_DISK_SITES}; i++) {
    if (i >= uSiteCount) break;
    vec3 d = p - uSites[i].xyz;
    float d2 = dot(d, d);
    if (d2 > uSites[i].w) continue;
    float s = d2 - uSites[i].w;
    if (s < best) { best = s; bi = i; }
  }
  if (bi < 0) return vec4(0.0);
  vec4 info = uSiteInfo[0];
  for (int i = 0; i < ${MAX_DISK_SITES}; i++) { if (i == bi) info = uSiteInfo[i]; }
  // Best score among *other* factions (sites of the same faction don't form a border).
  float other = 1e9;
  for (int i = 0; i < ${MAX_DISK_SITES}; i++) {
    if (i >= uSiteCount) break;
    if (abs(uSiteInfo[i].a - info.a) < 0.5) continue;
    vec3 d = p - uSites[i].xyz;
    float d2 = dot(d, d);
    if (d2 > uSites[i].w) continue;
    other = min(other, d2 - uSites[i].w);
  }
  // Borders: where another faction's score is about to win, or at the edge of reach.
  float gap = min(other - best, -best);
  float w = fwidth(gap) * 1.5;
  return vec4(info.rgb, gap < w ? 2.0 : 1.0);
}
`;

export function diskTerritoryUniforms() {
  return {
    uSites: { value: Array.from({ length: MAX_DISK_SITES }, () => new THREE.Vector4()) },
    uSiteInfo: { value: Array.from({ length: MAX_DISK_SITES }, () => new THREE.Vector4()) },
    uSiteCount: { value: 0 },
    uTerritory: { value: 0 },
  };
}

/** Load the sites nearest the disk (by how far inside the disk their reach extends) into the uniforms. */
export function updateDiskSites(u: ReturnType<typeof diskTerritoryUniforms>, t: Territory | null, center: THREE.Vector3, radius: number): void {
  if (!t) { u.uSiteCount.value = 0; return; }
  const cand = t.sites
    .map((s) => ({ s, gap: s.pos.distanceTo(center) - Math.sqrt(s.r2) }))
    .filter((c) => c.gap < radius)
    .sort((a, b) => a.gap - b.gap)
    .slice(0, MAX_DISK_SITES);
  cand.forEach(({ s }, k) => {
    u.uSites.value[k].set(s.pos.x, s.pos.y, s.pos.z, s.r2);
    const c = t.factions[s.faction].color;
    u.uSiteInfo.value[k].set(c.r, c.g, c.b, s.faction);
  });
  u.uSiteCount.value = cand.length;
}

// ------------------------------------------------------------------ (iii) 3D border shells

const shellVertex = /* glsl */ `
varying vec3 vNormal;
varying vec3 vView;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vNormal = normalize(normalMatrix * normal);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const shellFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  // Fresnel-style rim: faces seen edge-on glow, faces seen head-on stay nearly clear.
  float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.0);
  gl_FragColor = vec4(uColor, uOpacity * (0.12 + 0.88 * rim));
}`;

/** One translucent iso-surface per faction, sampled on a grid covering every site's reach. */
export class TerritoryShells {
  readonly group = new THREE.Group();
  private readonly materials: THREE.ShaderMaterial[] = [];

  build(t: Territory | null, resolution = 72): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      (child as THREE.Mesh).geometry.dispose();
    }
    for (const m of this.materials) m.dispose();
    this.materials.length = 0;
    if (!t) return;

    const box = new THREE.Box3();
    for (const s of t.sites) {
      const r = Math.sqrt(s.r2);
      box.expandByPoint(s.pos.clone().addScalar(r)).expandByPoint(s.pos.clone().subScalar(r));
    }
    const center = box.getCenter(new THREE.Vector3());
    const half = (Math.max(...box.getSize(new THREE.Vector3()).toArray()) / 2) * 1.08 + 0.5;
    const n = resolution, h = n / 2, F = t.factions.length;

    const meshes = t.factions.map((f) => {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: f.color.clone() }, uOpacity: { value: 0.5 } },
        vertexShader: shellVertex,
        fragmentShader: shellFragment,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.materials.push(mat);
      const mc = new MarchingCubes(n, mat, false, false, 120000);
      mc.isolation = 0;
      mc.position.copy(center);
      mc.scale.setScalar(half);
      mc.renderOrder = 6;
      mc.frustumCulled = false;
      return mc;
    });

    // Field per faction: its best (r² − d²) minus the best of any other faction, clamped at 0
    // for "unclaimed". Positive exactly where that faction owns the point.
    const g = new Float32Array(F);
    for (let z = 0; z < n; z++) {
      const wz = center.z + ((z - h) / h) * half;
      for (let y = 0; y < n; y++) {
        const wy = center.y + ((y - h) / h) * half;
        for (let x = 0; x < n; x++) {
          const wx = center.x + ((x - h) / h) * half;
          g.fill(-Infinity);
          for (const s of t.sites) {
            const v = s.r2 - ((wx - s.pos.x) ** 2 + (wy - s.pos.y) ** 2 + (wz - s.pos.z) ** 2);
            if (v > g[s.faction]) g[s.faction] = v;
          }
          const q = x + y * n + z * n * n;
          for (let f = 0; f < F; f++) {
            let other = 0;
            for (let o = 0; o < F; o++) if (o !== f && g[o] > other) other = g[o];
            // The cube polygoniser treats field < isolation as "inside", so negate.
            meshes[f].field[q] = -(g[f] - other);
          }
        }
      }
    }
    for (const mc of meshes) {
      mc.update();
      this.group.add(mc);
    }
  }

  setOpacity(o: number): void {
    for (const m of this.materials) m.uniforms.uOpacity.value = o;
  }
}
