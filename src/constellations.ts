import * as THREE from 'three';
import type { LabelSpec } from './labels';

interface ConstellationMeta {
  version: number;
  count: number;
  names: string[];
  abbr: string[];
  segs: number[][];
}

/** Loads public/data/constellations.json (tools/build_constellations.py); null if missing. */
async function loadConstellations(): Promise<ConstellationMeta | null> {
  try {
    const res = await fetch('./data/constellations.json');
    if (!res.ok) return null;
    const m = (await res.json()) as ConstellationMeta;
    return m.version === 1 ? m : null;
  } catch {
    return null;
  }
}

/**
 * Constellation stick figures drawn between the stars' true 3D positions. From Sol they match the
 * sky; anywhere else they fall apart. Each figure is labelled at the average of its vertices.
 */
export class Constellations {
  readonly lines: THREE.LineSegments;
  specs: LabelSpec[] = [];

  private constructor(meta: ConstellationMeta) {
    const all: number[] = [];
    meta.segs.forEach((segs, k) => {
      for (const v of segs) all.push(v);
      const c = new THREE.Vector3();
      for (let j = 0; j < segs.length; j += 3) c.x += segs[j], c.y += segs[j + 1], c.z += segs[j + 2];
      c.divideScalar(segs.length / 3);
      this.specs.push({ key: `con-${meta.abbr[k]}`, world: c, text: meta.names[k], cls: 'constellation', fixed: true, centred: true });
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(all, 3));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x6f8fc8, transparent: true, opacity: 0.35, depthWrite: false }));
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 2;
    this.lines.visible = false;
  }

  static async load(): Promise<Constellations | null> {
    const meta = await loadConstellations();
    return meta ? new Constellations(meta) : null;
  }
}
