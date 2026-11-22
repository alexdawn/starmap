import * as THREE from 'three';
import { PC_TO_LY, type CompassMode, type Units } from './settings';
import { diskTerritoryGlsl, diskTerritoryUniforms } from './territory';
import { t, type StringKey } from './i18n';

export const RADAR_COLOR = 0x4cc3ef;

export interface RadarAnchor {
  key: string;
  local: THREE.Vector3; // offset from the radar centre
  text: string;
  sub?: string;
  cls: 'compass' | 'ring';
}

/** Galactic longitude (degrees) -> unit direction on the XZ plane. l = 0 is +X, l = 90 is -Z. */
export function longitudeDir(lDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const l = THREE.MathUtils.degToRad(lDeg);
  return out.set(Math.cos(l), 0, -Math.sin(l));
}

const CARDINALS: [number, StringKey][] = [
  [0, 'compass.coreward'],
  [90, 'compass.spinward'],
  [180, 'compass.rimward'],
  [270, 'compass.trailing'],
];

function niceStep(radius: number): number {
  for (const s of [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200]) {
    if (radius / s <= 5) return s;
  }
  return 500;
}

function circlePoints(r: number, segments: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    out.push(Math.cos(a0) * r, 0, Math.sin(a0) * r, Math.cos(a1) * r, 0, Math.sin(a1) * r);
  }
  return out;
}

function lineMaterial(opacity: number): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color: RADAR_COLOR, transparent: true, opacity, depthWrite: false });
}

function segments(points: number[], material: THREE.Material): THREE.LineSegments {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  return new THREE.LineSegments(g, material);
}

/** The galactic-plane compass disk. Always centred on the focus and parallel to the galactic plane. */
export class Radar {
  readonly group = new THREE.Group();
  anchors: RadarAnchor[] = [];
  private ringLines: THREE.LineSegments | null = null;
  /** Territory slice uniforms (sites near the focus), updated by the app each frame. */
  readonly territory = diskTerritoryUniforms();

  build(radius: number, units: Units, compass: CompassMode, rings: boolean, ringLabels: boolean): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      const m = child as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material)?.dispose();
    }
    this.anchors = [];

    const fill = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 96).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        uniforms: this.territory,
        vertexShader: /* glsl */ `
          varying vec3 vWorld;
          void main() {
            vec4 w = modelMatrix * vec4(position, 1.0);
            vWorld = w.xyz;
            gl_Position = projectionMatrix * viewMatrix * w;
          }`,
        fragmentShader: /* glsl */ `
          ${diskTerritoryGlsl}
          varying vec3 vWorld;
          void main() {
            vec3 col = vec3(0.039, 0.208, 0.314);
            float a = 0.28;
            vec4 t = territoryAt(vWorld);
            if (t.a > 1.5) { col = t.rgb; a = 0.85; }
            else if (t.a > 0.5) { col = mix(col, t.rgb, 0.45); a = 0.36; }
            gl_FragColor = vec4(col, a);
          }`,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    fill.renderOrder = 0;
    this.group.add(fill);

    const rim = segments(circlePoints(radius, 128), lineMaterial(0.85));
    rim.renderOrder = 1;
    this.group.add(rim);

    // Distance rings, in the display unit so the labels are round numbers.
    const unitScale = units === 'ly' ? PC_TO_LY : 1;
    const step = niceStep(radius * unitScale);
    const ringPts: number[] = [];
    const ringDir = longitudeDir(45);
    for (let k = 1; k * step < radius * unitScale * 0.999; k++) {
      const rPc = (k * step) / unitScale;
      ringPts.push(...circlePoints(rPc, 96));
      if (ringLabels && rings) {
        this.anchors.push({ key: `ring-${k}`, local: ringDir.clone().multiplyScalar(rPc), text: `${k * step} ${units}`, cls: 'ring' });
      }
    }
    if (ringPts.length) {
      this.ringLines = segments(ringPts, lineMaterial(0.28));
      this.ringLines.visible = rings;
      this.ringLines.renderOrder = 1;
      this.group.add(this.ringLines);
    }

    // Spokes every 30 degrees, cardinal ones brighter.
    const minor: number[] = [];
    const major: number[] = [];
    const d = new THREE.Vector3();
    for (let l = 0; l < 360; l += 30) {
      longitudeDir(l, d);
      const target = l % 90 === 0 ? major : minor;
      const inner = l % 90 === 0 ? 0 : radius * 0.2;
      target.push(d.x * inner, 0, d.z * inner, d.x * radius, 0, d.z * radius);
    }
    this.group.add(segments(minor, lineMaterial(0.12)));
    this.group.add(segments(major, lineMaterial(0.4)));

    if (compass !== 'off') {
      for (const [l, name] of CARDINALS) {
        this.anchors.push({
          key: `compass-${l}`,
          local: longitudeDir(l).multiplyScalar(radius * 1.07),
          text: compass === 'names' ? t(name) : t('compass.degrees', { deg: l }),
          sub: compass === 'names' ? t('compass.degrees', { deg: l }) : undefined,
          cls: 'compass',
        });
      }
    }
  }
}
