import * as THREE from 'three';
import { SUN_ABSMAG, type StarData } from './data';
import { relativityGlsl, relativityUniforms } from './flight';

const vertexShader = /* glsl */ `
${relativityGlsl}
attribute vec3 aColor;
attribute float aHighlight; // 1 for lore systems: shown whatever the magnitude limit
attribute vec4 aOwner; // faction colour, a = 1 if inside a faction's territory
uniform float uTerritoryTint;
attribute float absmag;
uniform vec3 uFocus;
uniform vec3 uSol;
uniform float uShowSol;
uniform float uHideFocus;
uniform float uVisRadius;
uniform float uRadarRadius;
uniform float uMagLimit;
uniform float uUseColor;
uniform float uUseLum;
uniform float uSizeScale;
uniform float uViewScale;
uniform float uCamDist;
uniform float uNearFade;
uniform float uPixelRatio;
varying vec3 vColor;
varying float vAlpha;
varying float vSize;

float nearAlpha(float depth) {
  float t = uCamDist * uNearFade;
  if (t <= 0.0) return 1.0;
  return smoothstep(t * 0.35, t, depth);
}

void main() {
  float D;
  vec3 pos = relApparent(position, D);
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(-mv.z, 1e-3);
  float dF = distance(position, uFocus);

  float lum = pow(10.0, 0.4 * (${SUN_ABSMAG.toFixed(3)} - absmag));
  float lumLog = log(lum) / log(10.0);
  float s = uUseLum > 0.5 ? clamp(pow(lum, 0.2), 0.45, 3.5) : 1.0;
  float a = uUseLum > 0.5 ? clamp(0.8 + 0.12 * lumLog, 0.35, 1.0) : 0.9;

  bool isFocus = dF < 1e-4;
  bool isSol = uShowSol > 0.5 && distance(position, uSol) < 1e-4;
  if (!isFocus) {
    if (!isSol) {
      a *= 1.0 - smoothstep(uVisRadius * 0.85, uVisRadius, dF);
      if (aHighlight < 0.5) a *= step(absmag, uMagLimit);
    }
    a *= mix(1.0, 0.55, smoothstep(uRadarRadius, uRadarRadius * 2.0, dF));
    a *= nearAlpha(depth);
  }

  if (isFocus && uHideFocus > 0.5) a = 0.0; // looking out from the focus

  float px = uSizeScale * s * 0.05 * uViewScale / depth;
  float boost = dopplerBoost(D);
  px *= sqrt(boost);
  px = clamp(px, 2.0 * uPixelRatio, 56.0 * uPixelRatio);

  vAlpha = min(1.0, a * boost);
  vSize = px / uPixelRatio;
  vec3 base = uUseColor > 0.5 ? aColor : vec3(0.92, 0.95, 1.0);
  if (uTerritoryTint > 0.5 && aOwner.a > 0.5) base = mix(base, aOwner.rgb, 0.75);
  vColor = dopplerColor(base, D);
  gl_PointSize = a > 0.004 ? px : 0.0;
}
`;

/** Round star point with a core and halo; shared by the background sky. */
export const starFragmentShader = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying float vSize;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float core = 1.0 - smoothstep(0.0, 0.45, r);
  float halo = pow(1.0 - r, 3.0) * 0.55;
  // Tiny points can't show a profile; draw them as flat dots instead.
  float profile = mix(1.0 - smoothstep(0.7, 1.0, r), core + halo, smoothstep(3.0, 8.0, vSize));
  vec3 c = mix(vColor, vec3(1.0), core * 0.45);
  gl_FragColor = vec4(c, clamp(profile, 0.0, 1.0) * vAlpha);
}
`;

export class StarField {
  readonly points: THREE.Points;
  readonly material: THREE.ShaderMaterial;

  constructor(data: StarData) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(data.colors, 3));
    g.setAttribute('absmag', new THREE.BufferAttribute(data.absmag, 1));
    g.setAttribute('aHighlight', new THREE.BufferAttribute(new Float32Array(data.count), 1));
    g.setAttribute('aOwner', new THREE.BufferAttribute(new Float32Array(data.count * 4), 4));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        ...relativityUniforms(),
        uFocus: { value: new THREE.Vector3() },
        uTerritoryTint: { value: 0 },
        uSol: { value: new THREE.Vector3(data.positions[0], data.positions[1], data.positions[2]) },
        uShowSol: { value: 1 },
        uHideFocus: { value: 0 },
        uVisRadius: { value: 20 },
        uRadarRadius: { value: 5 },
        uMagLimit: { value: 20 },
        uUseColor: { value: 1 },
        uUseLum: { value: 1 },
        uSizeScale: { value: 1 },
        uViewScale: { value: 1000 },
        uCamDist: { value: 10 },
        uNearFade: { value: 0.5 },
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
    this.points.renderOrder = 10;
  }

  get uniforms() {
    return this.material.uniforms;
  }

  /** Per-star faction colours (rgba, a = owned) from territory.ownerColors. */
  setOwners(colors: Float32Array): void {
    const attr = this.points.geometry.getAttribute('aOwner') as THREE.BufferAttribute;
    (attr.array as Float32Array).set(colors);
    attr.needsUpdate = true;
  }

  /** Mark stars that ignore the magnitude limit (lore highlights). */
  setHighlighted(stars: Iterable<number>): void {
    const attr = this.points.geometry.getAttribute('aHighlight') as THREE.BufferAttribute;
    (attr.array as Float32Array).fill(0);
    for (const i of stars) attr.setX(i, 1);
    attr.needsUpdate = true;
  }
}
