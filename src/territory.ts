import * as THREE from 'three';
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

/** Per-star RGBA (alpha = owned) for tinting stars and markers; hidden factions are left untinted. */
export function ownerColors(data: StarData, t: Territory | null, hidden: ReadonlySet<number> = new Set()): Float32Array {
  const out = new Float32Array(data.count * 4);
  if (!t) return out;
  for (let i = 0; i < data.count; i++) {
    const f = t.ownerOfStar[i];
    if (f < 0 || hidden.has(f)) continue;
    const c = t.factions[f].color;
    out.set([c.r, c.g, c.b, 1], i * 4);
  }
  return out;
}

// ------------------------------------------------------------------ (ii) compass-disk slice

export const MAX_DISK_SITES = 64;

export const diskTerritoryGlsl = /* glsl */ `
uniform vec4 uSites[${MAX_DISK_SITES}];   // xyz world position, w = reach²
uniform vec4 uSiteInfo[${MAX_DISK_SITES}]; // rgb faction colour, a = faction index (negative: hidden)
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
  // Hidden factions still claim their space (so others don't spill into it), but draw nothing.
  if (info.a < 0.0) return vec4(0.0);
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
export function updateDiskSites(
  u: ReturnType<typeof diskTerritoryUniforms>, t: Territory | null, center: THREE.Vector3, radius: number, hidden: ReadonlySet<number> = new Set(),
): void {
  if (!t) { u.uSiteCount.value = 0; return; }
  const cand = t.sites
    .map((s) => ({ s, gap: s.pos.distanceTo(center) - Math.sqrt(s.r2) }))
    .filter((c) => c.gap < radius)
    .sort((a, b) => a.gap - b.gap)
    .slice(0, MAX_DISK_SITES);
  cand.forEach(({ s }, k) => {
    u.uSites.value[k].set(s.pos.x, s.pos.y, s.pos.z, s.r2);
    const c = t.factions[s.faction].color;
    u.uSiteInfo.value[k].set(c.r, c.g, c.b, hidden.has(s.faction) ? -1 - s.faction : s.faction);
  });
  u.uSiteCount.value = cand.length;
}

// ------------------------------------------------------------------ (iii) 3D border shells

/** Max other sites a border piece is clipped against (the nearest overlapping ones). */
const MAX_NEIGHBOURS = 48;

const shellVertex = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vView = normalize(cameraPosition - w.xyz);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/**
 * Fragment shader shared by both border pieces. Power score of site i at p: |p − sᵢ|² − rᵢ².
 * A sphere fragment survives if no other site's score is negative there (nothing else claims it).
 * A plane fragment (border between sites A and B, where their scores are equal) survives if no
 * other site scores lower. Seams between same-faction bubbles vanish exactly, at any zoom.
 */
const shellFragment = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uBackColor;
uniform float uOpacity;
uniform vec4 uSelf;            // xyz site, w = r² (the score this fragment is compared against)
uniform float uPlane;          // 0 sphere, 1 plane
uniform vec4 uNbr[${MAX_NEIGHBOURS}];
uniform int uNbrCount;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  vec3 d0 = vWorld - uSelf.xyz;
  float own = uPlane > 0.5 ? dot(d0, d0) - uSelf.w : 0.0;
  for (int i = 0; i < ${MAX_NEIGHBOURS}; i++) {
    if (i >= uNbrCount) break;
    vec3 d = vWorld - uNbr[i].xyz;
    if (dot(d, d) - uNbr[i].w < own) discard;
  }
  // Fresnel-style rim: faces seen edge-on glow, faces seen head-on stay nearly clear.
  float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.0);
  vec3 col = gl_FrontFacing ? uColor : uBackColor;
  gl_FragColor = vec4(col, uOpacity * (0.12 + 0.88 * rim));
}`;

/** Translucent territory borders: clipped spheres around claimed systems and clipped planes between rivals. */
export class TerritoryShells {
  readonly group = new THREE.Group();
  private readonly opacity = { value: 0.5 };
  private readonly materials: THREE.ShaderMaterial[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];

  /** Hidden factions keep their place in the diagram (clipping others) but get no surfaces. */
  build(t: Territory | null, hidden: ReadonlySet<number> = new Set()): void {
    this.group.clear();
    for (const m of this.materials) m.dispose();
    for (const g of this.geometries) g.dispose();
    this.materials.length = this.geometries.length = 0;
    if (!t) return;

    const sites = t.sites;
    const r = sites.map((s) => Math.sqrt(s.r2));
    const overlaps = (a: number, b: number) => sites[a].pos.distanceTo(sites[b].pos) < r[a] + r[b];
    // Neighbours that can clip site a: overlapping sites, deepest overlap first.
    const nbrs = sites.map((_, a) =>
      sites
        .map((_, b) => b)
        .filter((b) => b !== a && overlaps(a, b))
        .sort((b, c) => sites[a].pos.distanceTo(sites[b].pos) - r[b] - (sites[a].pos.distanceTo(sites[c].pos) - r[c]))
    );
    const sphere = new THREE.SphereGeometry(1, 64, 40);
    const disc = new THREE.CircleGeometry(1, 96);
    this.geometries.push(sphere, disc);

    const material = (front: THREE.Color, back: THREE.Color, self: number, plane: boolean, clip: number[]) => {
      const list = clip.slice(0, MAX_NEIGHBOURS);
      const m = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: front },
          uBackColor: { value: back },
          uOpacity: this.opacity,
          uSelf: { value: new THREE.Vector4(sites[self].pos.x, sites[self].pos.y, sites[self].pos.z, sites[self].r2) },
          uPlane: { value: plane ? 1 : 0 },
          uNbr: { value: Array.from({ length: MAX_NEIGHBOURS }, (_, k) => {
            const s = sites[list[k]];
            return s ? new THREE.Vector4(s.pos.x, s.pos.y, s.pos.z, s.r2) : new THREE.Vector4();
          }) },
          uNbrCount: { value: list.length },
        },
        vertexShader: shellVertex,
        fragmentShader: shellFragment,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.materials.push(m);
      return m;
    };
    const colour = (k: number) => t.factions[sites[k].faction].color;

    sites.forEach((s, a) => {
      const shown = !hidden.has(s.faction);
      // Outer surface of the bubble (seen from outside in its own colour).
      if (shown) {
        const mesh = new THREE.Mesh(sphere, material(colour(a), colour(a), a, false, nbrs[a]));
        mesh.position.copy(s.pos);
        mesh.scale.setScalar(r[a]);
        mesh.renderOrder = 6;
        this.group.add(mesh);
      }

      // Borders with rival factions: the power plane between two overlapping sites, as a disc
      // covering the lens where both reach (|p − a|² − r_a² = |p − b|² − r_b² < 0).
      for (const b of nbrs[a]) {
        const bShown = !hidden.has(sites[b].faction);
        if (b < a || sites[b].faction === s.faction || (!shown && !bShown)) continue;
        const u = new THREE.Vector3().subVectors(sites[b].pos, s.pos);
        const D = u.length();
        u.divideScalar(D);
        const along = (D * D + s.r2 - sites[b].r2) / (2 * D);
        const rho2 = s.r2 - along * along;
        if (rho2 <= 0) continue;
        const clip = [...new Set([...nbrs[a], ...nbrs[b]])].filter((k) => k !== a && k !== b)
          .sort((k, l) => sites[k].pos.distanceTo(s.pos) - sites[l].pos.distanceTo(s.pos));
        // Normal points from a to b: from b's side you see a's wall in a's colour, and vice versa.
        // Against a hidden faction, the visible side's colour shows from both sides.
        const front = shown ? colour(a) : colour(b), back = bShown ? colour(b) : colour(a);
        const plane = new THREE.Mesh(disc, material(front, back, a, true, clip));
        plane.position.copy(s.pos).addScaledVector(u, along);
        plane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), u);
        plane.scale.setScalar(Math.sqrt(rho2) * 1.01);
        plane.renderOrder = 6;
        this.group.add(plane);
      }
    });
  }

  setOpacity(o: number): void {
    this.opacity.value = o;
  }
}
