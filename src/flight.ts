import * as THREE from 'three';
import type { StarData } from './data';

/**
 * GLSL shared by the star points and the warp streaks. While flying, each star is drawn where a
 * ship moving at `uBeta` (fraction of c) along `uVel` would see it:
 *  - aberration: directions bunch towards the direction of travel, cosθ' = (cosθ + β) / (1 + β cosθ)
 *  - Doppler factor D = 1 / (γ (1 − β cosθ')): > 1 ahead (blueshift, brighter), < 1 behind (redshift, dimmer)
 * Colour and brightness shifts are stylised rather than a full blackbody/spectral treatment.
 */
export const relativityGlsl = /* glsl */ `
uniform float uRel;
uniform vec3 uCamPos;
uniform vec3 uVel;
uniform float uBeta;
uniform float uAberration;
uniform float uDoppler;

vec3 relApparent(vec3 p, out float D) {
  D = 1.0;
  if (uRel < 0.5 || uBeta <= 0.0) return p;
  vec3 rel = p - uCamPos;
  float d = length(rel);
  if (d < 1e-6) return p;
  vec3 n = rel / d;
  float c = dot(n, uVel);
  float b = uBeta;
  float g = inversesqrt(1.0 - b * b);
  if (uAberration < 0.5) {
    D = 1.0 / (g * (1.0 - b * c));
    return p;
  }
  float c2 = (c + b) / (1.0 + b * c);
  D = 1.0 / (g * (1.0 - b * c2));
  vec3 perp = n - c * uVel;
  float pl = length(perp);
  if (pl < 1e-6) return p;
  vec3 n2 = uVel * c2 + (perp / pl) * sqrt(max(0.0, 1.0 - c2 * c2));
  return uCamPos + n2 * d;
}

vec3 dopplerColor(vec3 col, float D) {
  if (uDoppler < 0.5 || uRel < 0.5) return col;
  if (D >= 1.0) return mix(col, vec3(0.55, 0.72, 1.0), clamp((D - 1.0) * 0.6, 0.0, 0.92));
  return mix(col, vec3(1.0, 0.28, 0.1), clamp((1.0 - D) * 1.8, 0.0, 0.92));
}

float dopplerBoost(float D) {
  return (uDoppler < 0.5 || uRel < 0.5) ? 1.0 : clamp(D * D * D, 0.03, 8.0);
}
`;

export function relativityUniforms() {
  return {
    uRel: { value: 0 },
    uCamPos: { value: new THREE.Vector3() },
    uVel: { value: new THREE.Vector3(1, 0, 0) },
    uBeta: { value: 0 },
    uAberration: { value: 1 },
    uDoppler: { value: 1 },
  };
}

/** Warp streaks: one line per star, its tail pointing back along the direction of travel. */
export class Streaks {
  readonly mesh: THREE.LineSegments;
  readonly material: THREE.ShaderMaterial;

  constructor(data: StarData) {
    const n = data.count;
    const pos = new Float32Array(n * 6);
    const col = new Float32Array(n * 6);
    const end = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 2; k++) {
        pos.set(data.positions.subarray(i * 3, i * 3 + 3), (i * 2 + k) * 3);
        col.set(data.colors.subarray(i * 3, i * 3 + 3), (i * 2 + k) * 3);
        end[i * 2 + k] = k;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...relativityUniforms(), uStreak: { value: 0 }, uRange: { value: 25 } },
      vertexShader: /* glsl */ `
        ${relativityGlsl}
        attribute vec3 aColor;
        attribute float aEnd;
        uniform float uStreak;
        uniform float uRange;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float D;
          vec3 p = relApparent(position, D);
          float d = distance(position, uCamPos);
          // Past positions lie ahead of the ship, so tails point towards the vanishing point.
          vec3 q = p + uVel * uStreak * aEnd;
          vAlpha = (1.0 - smoothstep(uRange * 0.4, uRange, d)) * mix(0.9, 0.0, aEnd) * clamp(dopplerBoost(D), 0.2, 1.5);
          vColor = dopplerColor(aColor, D);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(q, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() { gl_FragColor = vec4(vColor, vAlpha); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.LineSegments(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
    this.mesh.visible = false;
  }
}

export interface FlightPose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  direction: THREE.Vector3; // unit direction of travel (or of the current leg while turning)
  speed: number; // 0..1 fraction of cruise speed
  leg: number; // index of the current/next leg
  done: boolean;
}

const TURN_S = 1.1; // pause at each waypoint while turning to face the next one
const SAMPLES = 256;

// Speed profile over a leg: ramp up, cruise, ramp down. `travelled` is its normalised integral.
const profile = new Float32Array(SAMPLES + 1);
const travelled = new Float32Array(SAMPLES + 1);
{
  const ss = (e0: number, e1: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };
  let acc = 0;
  for (let k = 0; k <= SAMPLES; k++) {
    const u = k / SAMPLES;
    profile[k] = ss(0, 0.3, u) * (1 - ss(0.7, 1, u));
    if (k > 0) acc += (profile[k] + profile[k - 1]) / 2;
    travelled[k] = acc;
  }
  for (let k = 0; k <= SAMPLES; k++) travelled[k] /= acc;
}

function sample(table: Float32Array, u: number): number {
  const x = Math.min(1, Math.max(0, u)) * SAMPLES;
  const k = Math.min(SAMPLES - 1, Math.floor(x));
  return table[k] + (table[k + 1] - table[k]) * (x - k);
}

/** Timeline for flying a route: turn to face the first leg, then fly each leg, turning at waypoints. */
export class Flight {
  private readonly dirs: THREE.Vector3[] = [];
  private readonly quats: THREE.Quaternion[] = [];
  private readonly legTimes: number[] = [];
  private readonly t0: number;
  private readonly m = new THREE.Matrix4();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly pose: FlightPose = {
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    direction: new THREE.Vector3(),
    speed: 0,
    leg: 0,
    done: false,
  };

  constructor(
    private readonly points: THREE.Vector3[],
    legSeconds: number,
    private readonly startQuat: THREE.Quaternion,
    private readonly startPos: THREE.Vector3,
    now: number,
  ) {
    for (let i = 0; i + 1 < points.length; i++) {
      const d = new THREE.Vector3().subVectors(points[i + 1], points[i]);
      const len = d.length();
      d.normalize();
      this.dirs.push(d);
      this.quats.push(this.lookQuat(d));
      this.legTimes.push(legSeconds * Math.min(2, Math.max(0.6, Math.sqrt(len / 2))));
    }
    this.t0 = now;
  }

  private lookQuat(dir: THREE.Vector3): THREE.Quaternion {
    // Avoid a degenerate basis when flying straight up/down the galactic pole.
    const up = Math.abs(dir.y) > 0.98 ? new THREE.Vector3(1, 0, 0) : this.up;
    this.m.lookAt(new THREE.Vector3(), dir, up);
    return new THREE.Quaternion().setFromRotationMatrix(this.m);
  }

  get legCount(): number {
    return this.dirs.length;
  }

  update(now: number): FlightPose {
    let t = (now - this.t0) / 1000;
    const p = this.pose;
    // A small lift so the camera passes just above each star instead of through it.
    const lift = (_i: number) => this.up.clone().multiplyScalar(0.02);

    for (let i = 0; i < this.dirs.length; i++) {
      // Turn phase. The first turn also glides from wherever the orbit camera was.
      if (t < TURN_S) {
        const u = t / TURN_S;
        const e = u * u * (3 - 2 * u);
        const fromQ = i === 0 ? this.startQuat : this.quats[i - 1];
        p.quaternion.slerpQuaternions(fromQ, this.quats[i], e);
        const at = this.points[i].clone().add(lift(i));
        p.position.copy(i === 0 ? this.startPos.clone().lerp(at, e) : at);
        p.direction.copy(this.dirs[i]);
        p.speed = 0;
        p.leg = i;
        p.done = false;
        return p;
      }
      t -= TURN_S;
      // Flight phase.
      if (t < this.legTimes[i]) {
        const u = t / this.legTimes[i];
        p.position.lerpVectors(this.points[i], this.points[i + 1], sample(travelled, u)).add(lift(i));
        p.quaternion.copy(this.quats[i]);
        p.direction.copy(this.dirs[i]);
        p.speed = sample(profile, u);
        p.leg = i;
        p.done = false;
        return p;
      }
      t -= this.legTimes[i];
    }
    const last = this.dirs.length - 1;
    p.position.copy(this.points[this.points.length - 1]).add(lift(last));
    p.quaternion.copy(this.quats[last]);
    p.direction.copy(this.dirs[last]);
    p.speed = 0;
    p.leg = last;
    p.done = true;
    return p;
  }
}

/** JS mirror of `relApparent` (aberration only), so labels sit on the stars as drawn in flight. */
export function apparentPosition(p: THREE.Vector3, camPos: THREE.Vector3, vel: THREE.Vector3, beta: number, out: THREE.Vector3): THREE.Vector3 {
  out.copy(p);
  if (beta <= 0) return out;
  const rel = out.sub(camPos);
  const d = rel.length();
  if (d < 1e-6) return out.copy(p);
  rel.divideScalar(d);
  const c = rel.dot(vel);
  const c2 = (c + beta) / (1 + beta * c);
  const perp = rel.addScaledVector(vel, -c);
  const pl = perp.length();
  if (pl < 1e-6) return out.copy(p);
  perp.multiplyScalar(Math.sqrt(Math.max(0, 1 - c2 * c2)) / pl).addScaledVector(vel, c2);
  return perp.multiplyScalar(d).add(camPos);
}
