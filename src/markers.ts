import * as THREE from 'three';
import type { StarData } from './data';
import { RADAR_COLOR } from './radar';
import type { RadialMode } from './settings';

export interface MarkerOptions {
  radius: number;
  magLimit: number;
  focusIndex: number;
  diskSize: number;
  stems: boolean;
  disks: boolean;
  colour: boolean;
  radial: RadialMode;
  /** Optional per-star faction colours (rgba, a = owned); owned stars' disks take that colour. */
  owners?: Float32Array | null;
}

const WHITE = new THREE.Color(0xdde8ff);

const markerVertex = /* glsl */ `
uniform float uCamDist;
uniform float uNearFade;
uniform vec3 uColor;
attribute vec3 aAnchor;
#ifdef DASHED
attribute float lineDistance;
varying float vLineDist;
#endif
varying float vFade;
varying vec3 vColor;

void main() {
#ifdef USE_INSTANCING
  vec3 anchor = instanceMatrix[3].xyz;
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
#else
  vec3 anchor = aAnchor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
#endif
  float depth = -(modelViewMatrix * vec4(anchor, 1.0)).z;
  float t = uCamDist * uNearFade;
  vFade = t <= 0.0 ? 1.0 : smoothstep(t * 0.35, t, depth);
#ifdef USE_INSTANCING_COLOR
  vColor = instanceColor;
#else
  vColor = uColor;
#endif
#ifdef DASHED
  vLineDist = lineDistance;
#endif
  gl_Position = projectionMatrix * mv;
}
`;

const markerFragment = /* glsl */ `
uniform float uOpacity;
uniform float uDash;
uniform float uGap;
varying float vFade;
varying vec3 vColor;
#ifdef DASHED
varying float vLineDist;
#endif

void main() {
#ifdef DASHED
  if (mod(vLineDist, uDash + uGap) > uDash) discard;
#endif
  float a = uOpacity * vFade;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vColor, a);
}
`;

function markerMaterial(opacity: number, opts: { dashed?: boolean; color?: number } = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCamDist: { value: 10 },
      uNearFade: { value: 0.5 },
      uColor: { value: new THREE.Color(opts.color ?? RADAR_COLOR) },
      uOpacity: { value: opacity },
      uDash: { value: 0.1 },
      uGap: { value: 0.08 },
    },
    defines: opts.dashed ? { DASHED: '' } : {},
    vertexShader: markerVertex,
    fragmentShader: markerFragment,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Elite-radar style markers for stars inside the radar radius:
 *  - a stem from the compass plane up/down to the star (solid above, dashed below)
 *  - a small foot dot where the stem meets the plane
 *  - an equal-size disk at the star, parallel to the plane, so its apparent size reads as depth.
 */
export class Markers {
  readonly group = new THREE.Group();
  /** Star indices that currently have markers (and are therefore selectable). */
  selectable: number[] = [];

  private capacity = 0;
  private above!: THREE.LineSegments;
  private below!: THREE.LineSegments;
  private diskFill!: THREE.InstancedMesh;
  private diskRing!: THREE.InstancedMesh;
  private feet!: THREE.InstancedMesh;
  private radial!: THREE.LineSegments;

  private readonly aboveMat = markerMaterial(0.6);
  private readonly belowMat = markerMaterial(0.45, { dashed: true });
  private readonly fillMat = markerMaterial(0.2);
  private readonly ringMat = markerMaterial(0.7);
  private readonly footMat = markerMaterial(0.8);
  private readonly radialMat = markerMaterial(0.28);
  private readonly materials = [this.aboveMat, this.belowMat, this.fillMat, this.ringMat, this.footMat, this.radialMat];
  private readonly fillGeo = new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2);
  private readonly ringGeo = new THREE.RingGeometry(0.82, 1, 32).rotateX(-Math.PI / 2);
  private readonly footGeo = new THREE.CircleGeometry(1, 12).rotateX(-Math.PI / 2);

  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();

  constructor() {
    this.allocate(512);
  }

  private allocate(capacity: number): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      if (child instanceof THREE.LineSegments) child.geometry.dispose();
      if (child instanceof THREE.InstancedMesh) child.dispose();
    }
    this.capacity = capacity;

    const lineGeo = (dashed: boolean) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('aAnchor', new THREE.BufferAttribute(new Float32Array(capacity * 6), 3).setUsage(THREE.DynamicDrawUsage));
      if (dashed) g.setAttribute('lineDistance', new THREE.BufferAttribute(new Float32Array(capacity * 2), 1).setUsage(THREE.DynamicDrawUsage));
      return g;
    };
    this.above = new THREE.LineSegments(lineGeo(false), this.aboveMat);
    this.below = new THREE.LineSegments(lineGeo(true), this.belowMat);
    this.radial = new THREE.LineSegments(lineGeo(false), this.radialMat);
    this.diskFill = new THREE.InstancedMesh(this.fillGeo, this.fillMat, capacity);
    this.diskRing = new THREE.InstancedMesh(this.ringGeo, this.ringMat, capacity);
    this.feet = new THREE.InstancedMesh(this.footGeo, this.footMat, capacity);
    for (const mesh of [this.diskFill, this.diskRing]) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    }
    for (const obj of [this.radial, this.above, this.below, this.diskFill, this.diskRing, this.feet]) {
      obj.frustumCulled = false;
      obj.renderOrder = 2;
      this.group.add(obj);
    }
  }

  /** Per-frame camera uniforms for the near-camera fade. */
  setView(camDist: number, nearFade: number): void {
    for (const m of this.materials) {
      m.uniforms.uCamDist.value = camDist;
      m.uniforms.uNearFade.value = nearFade;
    }
  }

  build(data: StarData, center: THREE.Vector3, opt: MarkerOptions): void {
    const r2 = opt.radius * opt.radius;
    const sel: number[] = [];
    const p = data.positions;
    for (let i = 0; i < data.count; i++) {
      if (i === opt.focusIndex) continue;
      if (data.absmag[i] > opt.magLimit) continue;
      const dx = p[i * 3] - center.x, dy = p[i * 3 + 1] - center.y, dz = p[i * 3 + 2] - center.z;
      if (dx * dx + dy * dy + dz * dz <= r2) sel.push(i);
    }
    this.selectable = sel;
    if (sel.length > this.capacity) {
      let cap = this.capacity;
      while (cap < sel.length) cap *= 2;
      this.allocate(cap);
    }

    const diskR = opt.diskSize * opt.radius * 0.022;
    const footR = diskR * 0.3;
    const abovePos = this.above.geometry.getAttribute('position') as THREE.BufferAttribute;
    const belowPos = this.below.geometry.getAttribute('position') as THREE.BufferAttribute;
    const belowDist = this.below.geometry.getAttribute('lineDistance') as THREE.BufferAttribute;
    const aboveAnchor = this.above.geometry.getAttribute('aAnchor') as THREE.BufferAttribute;
    const belowAnchor = this.below.geometry.getAttribute('aAnchor') as THREE.BufferAttribute;
    const radialPos = this.radial.geometry.getAttribute('position') as THREE.BufferAttribute;
    const radialAnchor = this.radial.geometry.getAttribute('aAnchor') as THREE.BufferAttribute;
    let na = 0, nb = 0;
    const planeY = center.y;

    sel.forEach((i, k) => {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      const h = y - planeY;
      if (h >= 0) {
        abovePos.setXYZ(na * 2, x, planeY, z);
        abovePos.setXYZ(na * 2 + 1, x, y, z);
        aboveAnchor.setXYZ(na * 2, x, y, z);
        aboveAnchor.setXYZ(na * 2 + 1, x, y, z);
        na++;
      } else {
        belowPos.setXYZ(nb * 2, x, planeY, z);
        belowPos.setXYZ(nb * 2 + 1, x, y, z);
        belowAnchor.setXYZ(nb * 2, x, y, z);
        belowAnchor.setXYZ(nb * 2 + 1, x, y, z);
        belowDist.setX(nb * 2, 0);
        belowDist.setX(nb * 2 + 1, -h);
        nb++;
      }
      radialPos.setXYZ(k * 2, center.x, center.y, center.z);
      radialPos.setXYZ(k * 2 + 1, x, opt.radial === 'plane' ? planeY : y, z);
      radialAnchor.setXYZ(k * 2, x, y, z);
      radialAnchor.setXYZ(k * 2 + 1, x, y, z);
      this.m.compose(this.v.set(x, y, z), this.q, this.s.setScalar(diskR));
      this.diskFill.setMatrixAt(k, this.m);
      this.diskRing.setMatrixAt(k, this.m);
      this.m.compose(this.v.set(x, planeY, z), this.q, this.s.setScalar(footR));
      this.feet.setMatrixAt(k, this.m);
      if (opt.owners && opt.owners[i * 4 + 3] > 0) this.c.setRGB(opt.owners[i * 4], opt.owners[i * 4 + 1], opt.owners[i * 4 + 2]);
      else if (opt.colour) this.c.setRGB(data.colors[i * 3], data.colors[i * 3 + 1], data.colors[i * 3 + 2]);
      else this.c.copy(WHITE);
      this.diskFill.setColorAt(k, this.c);
      this.diskRing.setColorAt(k, this.c);
    });

    abovePos.needsUpdate = true;
    belowPos.needsUpdate = true;
    belowDist.needsUpdate = true;
    aboveAnchor.needsUpdate = true;
    belowAnchor.needsUpdate = true;
    radialPos.needsUpdate = true;
    radialAnchor.needsUpdate = true;
    this.radial.geometry.setDrawRange(0, sel.length * 2);
    this.radial.visible = opt.radial !== 'off';
    this.above.geometry.setDrawRange(0, na * 2);
    this.below.geometry.setDrawRange(0, nb * 2);
    this.belowMat.uniforms.uDash.value = opt.radius * 0.018;
    this.belowMat.uniforms.uGap.value = opt.radius * 0.014;

    for (const mesh of [this.diskFill, this.diskRing, this.feet]) {
      mesh.count = sel.length;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.above.visible = this.below.visible = this.feet.visible = opt.stems;
    this.diskFill.visible = this.diskRing.visible = opt.disks;
  }
}
