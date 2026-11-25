import * as THREE from 'three';

export interface LabelSpec {
  key: string;
  world: THREE.Vector3;
  text: string;
  sub?: string;
  cls: string; // 'star' | 'focus' | 'compass' | 'ring' (+ modifiers)
  /** Labels with `fixed` are always placed (compass, rings); others are decluttered in list order. */
  fixed?: boolean;
  /** Centre the label on its point (default: centred if fixed, otherwise to the right of it). */
  centred?: boolean;
  /** Accent colour, exposed to CSS as --c (lore tags). */
  color?: string;
  /** Decluttered like other free labels, but doesn't count towards (or stop at) the free-label cap. */
  uncounted?: boolean;
  /** Multiplier for opacity, e.g. near-camera fade. Computed by the caller per frame. */
  alpha?: number;
}

interface LabelEl {
  el: HTMLDivElement;
  text: string;
  sub: string;
  cls: string;
  color: string;
  w: number;
  h: number;
  shown: boolean;
}

interface Rect { x0: number; y0: number; x1: number; y1: number }

const STAR_OFFSET_X = 10;

/**
 * DOM label overlay with greedy screen-space decluttering. Callers pass labels in priority
 * order each frame; anything overlapping an already-placed label is hidden.
 */
export class LabelLayer {
  private readonly els = new Map<string, LabelEl>();
  private readonly v = new THREE.Vector3();
  private readonly placed: Rect[] = [];

  constructor(private readonly container: HTMLElement) {}

  private get(spec: LabelSpec): LabelEl {
    let le = this.els.get(spec.key);
    if (!le) {
      const el = document.createElement('div');
      this.container.appendChild(el);
      le = { el, text: '', sub: '', cls: '', color: '', w: 0, h: 0, shown: true };
      this.els.set(spec.key, le);
    }
    const sub = spec.sub ?? '';
    const color = spec.color ?? '';
    if (le.color !== color) {
      le.el.style.setProperty('--c', color);
      le.color = color;
    }
    if (le.text !== spec.text || le.sub !== sub || le.cls !== spec.cls) {
      le.el.className = `label ${spec.cls}`;
      le.el.replaceChildren();
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = spec.text;
      le.el.appendChild(name);
      if (sub) {
        const s = document.createElement('span');
        s.className = 'sub';
        s.textContent = sub;
        le.el.appendChild(s);
      }
      le.text = spec.text;
      le.sub = sub;
      le.cls = spec.cls;
      le.w = 0; // re-measure
    }
    return le;
  }

  private hide(le: LabelEl): void {
    if (le.shown) {
      le.el.style.display = 'none';
      le.shown = false;
    }
  }

  update(specs: LabelSpec[], camera: THREE.Camera, width: number, height: number, maxFree: number): void {
    const used = new Set<string>();
    this.placed.length = 0;
    let free = 0;

    // Fixed labels first so stars never cover the compass.
    const ordered = [...specs.filter((s) => s.fixed), ...specs.filter((s) => !s.fixed)];
    for (const spec of ordered) {
      const le = this.get(spec);
      used.add(spec.key);
      const alpha = spec.alpha ?? 1;
      this.v.copy(spec.world).project(camera);
      if (alpha < 0.05 || this.v.z > 1 || this.v.z < -1 || (!spec.fixed && !spec.uncounted && free >= maxFree)) {
        this.hide(le);
        continue;
      }
      const sx = (this.v.x * 0.5 + 0.5) * width;
      const sy = (-this.v.y * 0.5 + 0.5) * height;
      if (sx < -200 || sx > width + 200 || sy < -50 || sy > height + 50) {
        this.hide(le);
        continue;
      }
      if (!le.shown) {
        le.el.style.display = '';
        le.shown = true;
      }
      if (le.w === 0) {
        le.w = le.el.offsetWidth;
        le.h = le.el.offsetHeight;
      }
      const centred = spec.centred ?? spec.fixed;
      const x0 = centred ? sx - le.w / 2 : sx + STAR_OFFSET_X;
      const y0 = sy - le.h / 2;
      const rect = { x0, y0, x1: x0 + le.w, y1: y0 + le.h };
      if (!spec.fixed && this.placed.some((r) => rect.x0 < r.x1 && rect.x1 > r.x0 && rect.y0 < r.y1 && rect.y1 > r.y0)) {
        this.hide(le);
        continue;
      }
      this.placed.push(rect);
      if (!spec.fixed && !spec.uncounted) free++;
      le.el.style.transform = `translate3d(${x0.toFixed(1)}px, ${y0.toFixed(1)}px, 0)`;
      le.el.style.opacity = alpha.toFixed(2);
    }

    for (const [key, le] of this.els) {
      if (!used.has(key)) {
        le.el.remove();
        this.els.delete(key);
      }
    }
  }
}
