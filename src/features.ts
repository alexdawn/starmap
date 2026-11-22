import * as THREE from 'three';
import type { Strings } from './locale/en';

/**
 * Larger-scale features. "near" ones sit inside the map and get a ring + label; "far" ones lie
 * beyond the 100 pc catalogue and are shown as direction markers at the edge of the map, labelled
 * with their true distance. Positions are J2000 RA (hours) / Dec (degrees) / distance (pc),
 * approximate published values.
 */
export interface Feature {
  name: string;
  kind: keyof Strings['featureKinds'];
  ra: number;
  dec: number;
  dist: number;
  radius?: number; // pc, near features only
  note: string;
}

export const FEATURES: Feature[] = [
  // Inside the map — all three show up as clear overdensities in the merged catalogue.
  { name: 'Hyades', kind: 'openCluster', ra: 4.45, dec: 15.87, dist: 47, radius: 5, note: 'Nearest open cluster (Melotte 25), ~600 Myr old, the "V" of Taurus.' },
  { name: 'Coma Berenices Cluster', kind: 'openCluster', ra: 12.42, dec: 26.0, dist: 86, radius: 4, note: 'Melotte 111, a sparse cluster near the north galactic pole.' },
  { name: 'Ursa Major Moving Group', kind: 'movingGroup', ra: 12.9, dec: 55.5, dist: 25, radius: 4, note: 'Collinder 285: most of the Plough stars share one motion; the core is around Mizar–Alioth.' },
  // Beyond the map.
  { name: 'Pleiades', kind: 'openCluster', ra: 3.79, dec: 24.12, dist: 136, note: 'M45, the Seven Sisters.' },
  { name: 'Praesepe', kind: 'openCluster', ra: 8.67, dec: 19.67, dist: 186, note: 'M44, the Beehive.' },
  { name: 'IC 2602', kind: 'openCluster', ra: 10.72, dec: -64.4, dist: 150, note: 'The Southern Pleiades.' },
  { name: 'Alpha Persei Cluster', kind: 'openCluster', ra: 3.45, dec: 49.0, dist: 175, note: 'Melotte 20, around Mirfak.' },
  { name: 'Upper Scorpius', kind: 'obAssociation', ra: 16.2, dec: -24.0, dist: 145, note: 'Youngest part of Sco–Cen, the nearest region of recent massive-star formation.' },
  { name: 'RX J1856.5−3754', kind: 'neutronStar', ra: 18.94, dec: -37.9, dist: 123, note: 'Nearest known isolated neutron star.' },
  { name: 'PSR J0437−4715', kind: 'pulsar', ra: 4.62, dec: -47.25, dist: 156, note: 'Nearest millisecond pulsar.' },
  { name: 'Helix Nebula', kind: 'planetaryNebula', ra: 22.49, dec: -20.84, dist: 200, note: 'NGC 7293, one of the nearest planetary nebulae.' },
  { name: 'Orion Nebula', kind: 'nebula', ra: 5.59, dec: -5.39, dist: 412, note: 'M42, nearest large star-forming region.' },
  { name: 'Gaia BH1', kind: 'blackHole', ra: 17.478, dec: -0.58, dist: 480, note: 'Nearest known black hole (in a binary with a Sun-like star).' },
];

const EQ_TO_GAL = [
  [-0.0548755604, -0.8734370902, -0.4838350155],
  [0.4941094279, -0.444829630, 0.7469822445],
  [-0.867666149, -0.1980763734, 0.4559837762],
];

/** RA/Dec/distance -> three.js position (same frame as the star data). */
export function featurePosition(f: Feature, out = new THREE.Vector3()): THREE.Vector3 {
  const ra = (f.ra * 15 * Math.PI) / 180;
  const dec = (f.dec * Math.PI) / 180;
  const e = [f.dist * Math.cos(dec) * Math.cos(ra), f.dist * Math.cos(dec) * Math.sin(ra), f.dist * Math.sin(dec)];
  const g = EQ_TO_GAL.map((row) => row[0] * e[0] + row[1] * e[1] + row[2] * e[2]);
  return out.set(g[0], g[2], -g[1]);
}

/** Faint camera-facing rings around the in-map features. */
export class FeatureRings {
  readonly group = new THREE.Group();
  private readonly rings: THREE.LineLoop[] = [];

  constructor(features: Feature[]) {
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 96; k++) {
      const a = (k / 96) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineDashedMaterial({ color: 0xc9a7ff, transparent: true, opacity: 0.45, dashSize: 0.06, gapSize: 0.05, depthWrite: false });
    for (const f of features) {
      if (!f.radius) continue;
      const ring = new THREE.LineLoop(geo, mat);
      ring.computeLineDistances();
      featurePosition(f, ring.position);
      ring.scale.setScalar(f.radius);
      ring.renderOrder = 4;
      this.rings.push(ring);
      this.group.add(ring);
    }
  }

  /** Billboard the rings towards the camera. */
  face(camera: THREE.Camera): void {
    for (const r of this.rings) r.quaternion.copy(camera.quaternion);
  }
}
