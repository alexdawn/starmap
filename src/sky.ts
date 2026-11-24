import * as THREE from 'three';
import { relativityGlsl, relativityUniforms } from './flight';
import { starFragmentShader } from './stars';

/** Naked-eye stars beyond the map (tools/build_sky.py). */
export interface SkyData {
  count: number;
  magLimit: number;
  positions: Float32Array; // pc, same frame as the star data
  absmag: Float32Array;
  colors: Float32Array; // rgb 0..1
  names: Map<number, string>;
}

interface SkyMeta {
  version: number;
  count: number;
  magLimit: number;
  pos: number[];
  absmag: number[];
  rgb: number[];
  names: Record<string, string>;
}

/** Loads public/data/sky.json; null if it is missing (the layer is optional). */
export async function loadSky(): Promise<SkyData | null> {
  try {
    const res = await fetch('./data/sky.json');
    if (!res.ok) return null;
    const m = (await res.json()) as SkyMeta;
    if (m.version !== 1) return null;
    return {
      count: m.count,
      magLimit: m.magLimit,
      positions: Float32Array.from(m.pos),
      absmag: Float32Array.from(m.absmag),
      colors: Float32Array.from(m.rgb, (c) => c / 255),
      names: new Map(Object.entries(m.names).map(([k, v]) => [Number(k), v])),
    };
  } catch {
    return null;
  }
}

const vertexShader = /* glsl */ `
${relativityGlsl}
attribute vec3 aColor;
attribute float absmag;
uniform float uMagLimit;
uniform float uUseColor;
uniform float uSizeScale;
uniform float uPixelRatio;
varying vec3 vColor;
varying float vAlpha;
varying float vSize;

void main() {
  float D;
  vec3 pos = relApparent(position, D);
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;

  // Sized by apparent magnitude from wherever the camera is, like a real sky.
  float dist = max(distance(position, cameraPosition), 1.0);
  float m = absmag + 5.0 * log(dist / 10.0) / log(10.0);
  float boost = dopplerBoost(D);
  float px = uSizeScale * 1.4 * pow(10.0, 0.1 * (uMagLimit - m)) * sqrt(boost);
  px = clamp(px, 1.4, 10.0) * uPixelRatio;
  float a = clamp(0.3 + 0.11 * (uMagLimit - m), 0.25, 0.9) * (1.0 - smoothstep(uMagLimit, uMagLimit + 1.5, m));

  vAlpha = min(1.0, a * boost);
  vSize = px / uPixelRatio;
  vColor = dopplerColor(uUseColor > 0.5 ? aColor : vec3(0.92, 0.95, 1.0), D);
  gl_PointSize = vAlpha > 0.004 ? px : 0.0;
}
`;

/**
 * Background layer: the naked-eye stars the 100 pc map leaves out (Rigel, Deneb, most of Orion…),
 * drawn at their true positions but not selectable, routable or filtered.
 */
export class SkyField {
  readonly points: THREE.Points;
  readonly material: THREE.ShaderMaterial;

  constructor(readonly data: SkyData) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(data.colors, 3));
    g.setAttribute('absmag', new THREE.BufferAttribute(data.absmag, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        ...relativityUniforms(),
        uMagLimit: { value: data.magLimit },
        uUseColor: { value: 1 },
        uSizeScale: { value: 1 },
        uPixelRatio: { value: 1 },
      },
      vertexShader,
      fragmentShader: starFragmentShader,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 9;
  }

  get uniforms() {
    return this.material.uniforms;
  }

  position(i: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.fromArray(this.data.positions, i * 3);
  }

  /** Apparent magnitude of star i seen from `from`. */
  apparentMag(i: number, from: THREE.Vector3): number {
    const p = this.data.positions;
    const d = Math.max(1, Math.hypot(p[i * 3] - from.x, p[i * 3 + 1] - from.y, p[i * 3 + 2] - from.z));
    return this.data.absmag[i] + 5 * Math.log10(d / 10);
  }
}
