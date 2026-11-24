import * as THREE from 'three';
import { SUN_ABSMAG, type StarData } from './data';
import type { StarField } from './stars';

export const PLANET_COLOR = 0x6fe3c8;

const vertexShader = /* glsl */ `
attribute float absmag;
uniform vec3 uFocus;
uniform float uVisRadius;
uniform float uRadarRadius;
uniform float uMagLimit;
uniform float uUseLum;
uniform float uSizeScale;
uniform float uViewScale;
uniform float uCamDist;
uniform float uNearFade;
uniform float uPixelRatio;
uniform float uFar; // ring opacity beyond twice the radar radius
varying float vAlpha;

void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(-mv.z, 1e-3);
  float dF = distance(position, uFocus);

  // Same size and visibility rules as the star itself (stars.ts), so the ring hugs it.
  float lum = pow(10.0, 0.4 * (${SUN_ABSMAG.toFixed(3)} - absmag));
  float s = uUseLum > 0.5 ? clamp(pow(lum, 0.2), 0.45, 3.5) : 1.0;
  float px = clamp(uSizeScale * s * 0.05 * uViewScale / depth, 2.0 * uPixelRatio, 56.0 * uPixelRatio);
  px = clamp(px * 1.5 + 8.0 * uPixelRatio, 10.0 * uPixelRatio, 72.0 * uPixelRatio);

  float a = 1.0;
  if (dF > 1e-4) {
    a *= 1.0 - smoothstep(uVisRadius * 0.85, uVisRadius, dF);
    a *= step(absmag, uMagLimit);
    // Rings matter most near the focus; farther out they fade to uFar.
    a *= mix(1.0, uFar, smoothstep(uRadarRadius, uRadarRadius * 2.0, dF));
    float t = uCamDist * uNearFade;
    if (t > 0.0) a *= smoothstep(t * 0.35, t, depth);
  }
  vAlpha = a;
  gl_PointSize = a > 0.01 ? px : 0.0;
}
`;

const fragmentShader = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;

void main() {
  float r = length(gl_PointCoord * 2.0 - 1.0);
  float ring = smoothstep(0.66, 0.76, r) * (1.0 - smoothstep(0.86, 0.96, r));
  if (ring < 0.01) discard;
  gl_FragColor = vec4(uColor, ring * vAlpha * uOpacity);
}
`;

/** A thin ring around every star with known exoplanets. Shares the star field's view uniforms. */
export class PlanetRings {
  readonly points: THREE.Points;

  constructor(data: StarData, stars: StarField) {
    const hosts = [...data.planets.keys()];
    const pos = new Float32Array(hosts.length * 3);
    const mag = new Float32Array(hosts.length);
    hosts.forEach((i, k) => {
      pos.set(data.positions.subarray(i * 3, i * 3 + 3), k * 3);
      mag[k] = data.absmag[i];
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('absmag', new THREE.BufferAttribute(mag, 1));
    const u = stars.uniforms;
    const material = new THREE.ShaderMaterial({
      uniforms: {
        // Same uniform objects as the stars, so they follow every update.
        uFocus: u.uFocus, uVisRadius: u.uVisRadius, uRadarRadius: u.uRadarRadius, uMagLimit: u.uMagLimit,
        uUseLum: u.uUseLum, uSizeScale: u.uSizeScale, uViewScale: u.uViewScale, uCamDist: u.uCamDist,
        uNearFade: u.uNearFade, uPixelRatio: u.uPixelRatio,
        uColor: { value: new THREE.Color(PLANET_COLOR) },
        uOpacity: { value: 0.7 },
        uFar: { value: 0 },
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(g, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 11;
  }

  /** Show rings across the whole visible sphere (dimmed) or only around the radar. */
  set showFar(on: boolean) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uFar.value = on ? 0.4 : 0;
  }
}
