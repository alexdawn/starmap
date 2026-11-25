import * as THREE from 'three';

/** A star system: several stars within 0.1 pc of each other, or a single star. */
export class StarSystem {
  constructor(
    private readonly ownName: string | null, // null = use the primary star's name
    readonly primary: number, // index of the brightest member
    readonly members: number[],
    private readonly nameOf: (i: number) => string,
  ) {}

  get name(): string {
    return this.ownName ?? this.nameOf(this.primary);
  }
}

export const enum StarKind {
  Star = 0,
  WhiteDwarf = 1,
  BrownDwarf = 2,
}

/** A confirmed exoplanet (NASA Exoplanet Archive). Missing values are null. */
export interface Planet {
  letter: string;
  mass: number | null; // Earth masses
  massIsMin: boolean; // M sin i from radial velocity: a lower limit
  radius: number | null; // Earth radii, transiting planets only
  period: number | null; // days
  a: number | null; // semi-major axis, AU
  eqTemp: number | null; // K
  method: string;
  year: number | null;
}

export interface PlanetHost {
  host: string; // archive host name, e.g. "tau Cet"
  planets: Planet[];
}

export interface StarData {
  count: number;
  maxDist: number; // catalogue cut-off, pc
  extent: number; // farthest star from Sol, pc (a little beyond maxDist)
  nNamed: number; // stars [0, nNamed) have stored names; the rest are named by their Gaia DR3 id
  positions: Float32Array; // xyz per star, parsecs, three.js axes (galactic plane = XZ)
  absmag: Float32Array;
  colors: Float32Array; // rgb per star, 0..1
  kind: Uint8Array; // StarKind
  system: Uint32Array; // system index per star
  systems: StarSystem[];
  /** Exoplanet hosts by star index. */
  planets: Map<number, PlanetHost>;
  /** Number of known planets in each system (indexed by system). */
  systemPlanets: Uint16Array;
  name(i: number): string;
  spect(i: number): string;
  /** Star index for an exact (case-insensitive) star or system name, or -1. */
  findStar(name: string): number;
  /** All Gaia-only names, built on first use (for search). */
  gaiaNames(): string[];
}

interface StarsMeta {
  version: number;
  count: number;
  nNamed: number;
  maxDist: number;
  names: string[];
  spect: string[];
  systems: [string | null, number, number[]][];
  planets?: [number, string, [string, number | null, boolean, number | null, number | null, number | null, number | null, string, number | null][]][];
}

/** Download progress across all files: bytes so far and the expected total (null while unknown). */
export type Progress = (loaded: number, total: number | null) => void;

/**
 * Fetch as an ArrayBuffer, reporting bytes as they arrive. Content-Length is only trusted when the
 * response isn't compressed (otherwise it counts compressed bytes and the stream yields more).
 */
async function fetchBytes(url: string, report: (loaded: number, total: number | null) => void): Promise<ArrayBuffer> {
  const res = await fetchOk(url);
  const len = Number(res.headers.get('content-length'));
  const total = len > 0 && !res.headers.get('content-encoding') ? len : null;
  if (!res.body) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    report(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out.buffer;
}

async function fetchOk(url: string): Promise<Response> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return res;
}

const align8 = (x: number) => (x + 7) & ~7;

/** Loads the v2 dataset written by tools/build_stars.py (see its docstring for the layout). */
export async function loadStars(onProgress?: Progress): Promise<StarData> {
  // Both files count towards the progress; the total is known once both have reported a size.
  const parts = [{ loaded: 0, total: null as number | null }, { loaded: 0, total: null as number | null }];
  const track = (k: number) => (loaded: number, total: number | null) => {
    parts[k] = { loaded, total };
    const known = parts.every((p) => p.total !== null);
    onProgress?.(parts[0].loaded + parts[1].loaded, known ? parts[0].total! + parts[1].total! : null);
  };
  const [bin, meta] = await Promise.all([
    fetchBytes('./data/stars.bin', track(0)),
    fetchBytes('./data/stars.json', track(1)).then((b) => JSON.parse(new TextDecoder().decode(b)) as StarsMeta),
  ]);
  const head = new DataView(bin, 0, 16);
  const magic = String.fromCharCode(...new Uint8Array(bin, 0, 4));
  const n = head.getUint32(4, true);
  const nNamed = head.getUint32(8, true);
  if (magic !== 'STR2' || meta.version !== 2 || n !== meta.count || nNamed !== meta.nNamed) {
    throw new Error('stars.bin / stars.json are missing, mismatched or an old format; rebuild with tools/build_stars.py');
  }

  let off = 16;
  const positions = new Float32Array(bin.slice(off, off + n * 12));
  off = align8(off + n * 12);
  const mag16 = new Int16Array(bin, off, n);
  off = align8(off + n * 2);
  const rgb8 = new Uint8Array(bin, off, n * 3);
  const kind = new Uint8Array(bin.slice(off + n * 3, off + n * 4));
  off = align8(off + n * 4);
  const gaia = new BigUint64Array(bin, off, n - nNamed);

  const absmag = new Float32Array(n);
  for (let i = 0; i < n; i++) absmag[i] = mag16[i] / 100;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) colors[i] = rgb8[i] / 255;

  const name = (i: number) => (i < nNamed ? meta.names[i] : `Gaia DR3 ${gaia[i - nNamed]}`);
  const spect = (i: number) => (i < nNamed ? meta.spect[i] : '');

  // Multi-star systems come from the file; every other star is its own system.
  const system = new Uint32Array(n).fill(0xffffffff);
  const systems: StarSystem[] = [];
  for (const [sysName, primary, members] of meta.systems) {
    for (const i of members) system[i] = systems.length;
    systems.push(new StarSystem(sysName, primary, members, name));
  }
  for (let i = 0; i < n; i++) {
    if (system[i] === 0xffffffff) {
      system[i] = systems.length;
      systems.push(new StarSystem(null, i, [i], name));
    }
  }

  const planets = new Map<number, PlanetHost>();
  const systemPlanets = new Uint16Array(systems.length);
  for (const [star, host, list] of meta.planets ?? []) {
    planets.set(star, {
      host,
      planets: list.map(([letter, mass, massIsMin, radius, period, a, eqTemp, method, year]) => ({ letter, mass, massIsMin, radius, period, a, eqTemp, method, year })),
    });
    systemPlanets[system[star]] += list.length;
  }

  // Name lookup: stored names and multi-star system names (Gaia ids are parsed on demand).
  const byName = new Map<string, number>();
  meta.names.forEach((nm, i) => { if (!byName.has(nm.toLowerCase())) byName.set(nm.toLowerCase(), i); });
  for (const sys of systems) {
    if (sys.members.length > 1 && !byName.has(sys.name.toLowerCase())) byName.set(sys.name.toLowerCase(), sys.primary);
  }
  // Archive host names ("tau Cet", "TRAPPIST-1") are searchable too.
  for (const [star, h] of planets) if (!byName.has(h.host.toLowerCase())) byName.set(h.host.toLowerCase(), star);
  const findStar = (q: string): number => {
    const key = q.trim().toLowerCase();
    const hit = byName.get(key);
    if (hit !== undefined) return hit;
    const m = key.match(/^(?:gaia(?: dr3)?\s*)?(\d{6,})$/);
    if (m) {
      const id = BigInt(m[1]);
      for (let k = 0; k < gaia.length; k++) if (gaia[k] === id) return nNamed + k;
    }
    return -1;
  };
  let gaiaCache: string[] | null = null;
  const gaiaNames = () => (gaiaCache ??= Array.from(gaia, (g) => `Gaia DR3 ${g}`));

  // Farthest star from Sol (the catalogue cut is by one distance estimate, positions may use another).
  let extent2 = 0;
  for (let i = 0; i < n * 3; i += 3) extent2 = Math.max(extent2, positions[i] ** 2 + positions[i + 1] ** 2 + positions[i + 2] ** 2);

  return { count: n, maxDist: meta.maxDist, extent: Math.sqrt(extent2), nNamed, positions, absmag, colors, kind, system, systems, planets, systemPlanets, name, spect, findStar, gaiaNames };
}

export function starPosition(data: StarData, i: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(data.positions[i * 3], data.positions[i * 3 + 1], data.positions[i * 3 + 2]);
}

/** Sol's absolute visual magnitude as stored (catalogue 4.831, kept to 0.01), so Sol is exactly 1 L☉. */
export const SUN_ABSMAG = 4.83;

export function luminosity(absmag: number): number {
  return Math.pow(10, 0.4 * (SUN_ABSMAG - absmag));
}

/**
 * Main-sequence F, G or K star: the usual "could host a habitable planet" shortlist. The absolute
 * magnitude must fit an F0–K9 dwarf (2.0–8.5), which also catches catalogue types that are wrong
 * (several M dwarfs are listed as "K5"); when there is a spectral type it must be F/G/K with
 * luminosity class V or none (subdwarfs, white dwarfs and evolved stars are excluded).
 */
export function isHabitableDwarf(data: StarData, i: number): boolean {
  const mag = data.absmag[i];
  if (data.kind[i] !== StarKind.Star || mag < 2.0 || mag > 8.5) return false;
  const sp = data.spect(i).trim();
  if (!sp) return true;
  const m = sp.match(/^(sd)?([OBAFGKMLTYDCW])[\d.]*\s*(0|Ia|Ib|I{1,3}|IV|V|VI)?/);
  return !!m && !m[1] && 'FGK'.includes(m[2]) && (!m[3] || m[3] === 'V');
}
