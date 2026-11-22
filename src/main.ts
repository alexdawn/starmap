import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import GUI, { type Controller } from 'lil-gui';
import type { RouteOutcome } from './route';
import { Router } from './router';
import { FEATURES, FeatureRings, featurePosition } from './features';
import { loadStars, luminosity, starPosition, type StarData } from './data';
import { StarField } from './stars';
import { Radar } from './radar';
import { Markers } from './markers';
import { LabelLayer, type LabelSpec } from './labels';
import { defaultSettings, formatDistance, nearAlpha, PC_TO_LY, type Settings } from './settings';
import { entryColor, fetchBundledLore, loadSavedLoreText, loreTemplate, parseLore, saveLoreText, type LorePack } from './lore';
import { Flight, Streaks } from './flight';
import { buildTerritory, ownerColors, TerritoryShells, updateDiskSites, type Territory } from './territory';

const GLIDE_MS = 900;
const FOV = 50;

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const labelsEl = document.getElementById('labels') as HTMLDivElement;
const infoEl = document.getElementById('info') as HTMLDivElement;
const routeEl = document.getElementById('route') as HTMLDivElement;
const loreEl = document.getElementById('lore') as HTMLDivElement;
const hudEl = document.getElementById('flight-hud') as HTMLDivElement;
const toastEl = document.getElementById('toast') as HTMLDivElement;
const legendEl = document.getElementById('legend') as HTMLDivElement;
const ROUTE_COLOR = 0xffb347;
const LOCATION_KEY = 'starmap.location.v1';
const loadingEl = document.getElementById('loading') as HTMLDivElement;

async function start(): Promise<void> {
  let data: StarData;
  try {
    data = await loadStars();
  } catch (err) {
    loadingEl.textContent = `Could not load star data: ${(err as Error).message}`;
    throw err;
  }
  loadingEl.remove();
  new StarMap(data);
}

class StarMap {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly stars: StarField;
  private readonly radar = new Radar();
  private readonly markers = new Markers();
  private readonly labels = new LabelLayer(labelsEl);
  private readonly settings: Settings;
  private readonly gui: GUI;

  private focus = 0; // star index; Sol is always index 0
  private readonly center = new THREE.Vector3(); // animated focus position
  private glide: { from: THREE.Vector3; to: THREE.Vector3; t0: number } | null = null;
  private hover = -1;

  private radarDirty = true;
  private markersDirty = true;
  private candidatesDirty = true;
  private starSpecs: (LabelSpec & { star: number })[] = [];
  private radarSpecs: (LabelSpec & { local: THREE.Vector3 })[] = [];

  // Routing (system indices; -1 = unset)
  private location = 0; // system index of the player's current location
  private routePending = false;
  private readonly router: Router;
  private readonly featureRings = new FeatureRings(FEATURES);
  private featureSpecs: (LabelSpec & { far: boolean })[] = [];
  private routeOutcome: RouteOutcome | null = null;
  private routeSpecs: LabelSpec[] = [];
  private routeStars = new Set<number>(); // primaries on the route, always pickable
  private readonly routeMat = new LineMaterial({ color: ROUTE_COLOR, linewidth: 3, transparent: true, opacity: 0.9, depthWrite: false });
  private routeLine: Line2 | null = null;

  // Sol: label, line from the focus, and an edge pointer when it is off-screen
  private readonly solPos = new THREE.Vector3();
  private readonly solLine: THREE.Line;
  private readonly solPointer: HTMLDivElement;
  private solSpec: LabelSpec;

  // Lore
  private lore: LorePack | null = null;
  private loreSpecs: (LabelSpec & { star: number })[] = [];
  private loreStars = new Set<number>();

  // Territory
  private territory: Territory | null = null;
  private owners: Float32Array | null = null;
  private readonly shells = new TerritoryShells();

  // Fly-through
  private readonly streaks: Streaks;
  private flight: Flight | null = null;
  private flightSystems: number[] = [];
  private flightLegs: number[] = [];
  private toastTimer = 0;

  private readonly hoverRing = this.makeRing('pick-ring hover');
  private readonly focusRing = this.makeRing('pick-ring focus');
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private width = 1;
  private height = 1;

  constructor(private readonly data: StarData) {
    this.settings = defaultSettings(data.maxDist);
    // Any setting can be preset from the query string, e.g. ?visibleRadius=100&radarRadius=20&disk=false
    const settings = this.settings as unknown as Record<string, unknown>;
    for (const [k, v] of new URLSearchParams(location.search)) {
      if (!(k in settings)) continue;
      const cur = settings[k];
      settings[k] = typeof cur === 'number' ? Number(v) || cur : typeof cur === 'boolean' ? v !== 'false' && v !== '0' : v;
    }
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setClearColor(0x02040a);
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 5000);

    this.stars = new StarField(data);
    this.router = new Router(data);
    this.location = data.system[0];
    try {
      const saved = localStorage.getItem(LOCATION_KEY);
      const i = saved ? data.findStar(saved) : -1;
      if (i >= 0) this.location = data.system[i];
    } catch { /* no storage */ }
    this.buildFeatureSpecs();
    this.streaks = new Streaks(data);
    this.scene.add(this.radar.group, this.markers.group, this.stars.points, this.streaks.mesh, this.featureRings.group, this.shells.group);

    starPosition(data, 0, this.solPos);
    const solGeo = new THREE.BufferGeometry();
    solGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.solLine = new THREE.Line(solGeo, new THREE.LineBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.45, depthWrite: false }));
    this.solLine.frustumCulled = false;
    this.solLine.renderOrder = 3;
    this.scene.add(this.solLine);
    this.solSpec = { key: 'sol', world: this.solPos, text: 'Sol', cls: 'star sol', fixed: true, centred: false };
    this.solPointer = document.createElement('div');
    this.solPointer.id = 'sol-pointer';
    this.solPointer.innerHTML = '<span class="arrow">➤</span><span class="text"></span>';
    this.solPointer.addEventListener('click', () => this.focusOn(0));
    document.getElementById('app')!.appendChild(this.solPointer);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.6;
    this.controls.zoomSpeed = 1.1;
    this.controls.minDistance = 0.2;
    this.controls.maxDistance = Math.max(50, data.maxDist * 3);

    // Start snapped to Sol, looking slightly down onto the galactic plane towards the core.
    starPosition(data, 0, this.center);
    this.controls.target.copy(this.center);
    // Far enough back that the whole radar sphere fits in view (elevation ~28 degrees).
    const vHalf = THREE.MathUtils.degToRad(FOV / 2);
    const hHalf = Math.atan(Math.tan(vHalf) * (window.innerWidth / window.innerHeight));
    const startDist = (this.settings.radarRadius / Math.sin(Math.min(vHalf, hHalf))) * 1.05;
    this.camera.position.copy(this.center).add(new THREE.Vector3(-0.68, 0.47, 0.56).normalize().multiplyScalar(startDist));
    this.controls.update();

    this.gui = this.buildGui();
    this.bindPointer();
    this.bindKeys();
    this.bindSearch();
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.updateInfo();
    this.computeRoute();
    this.bindLoreDrop();
    void this.initLore();
    this.focusFromHash(true);
    window.addEventListener('hashchange', () => this.focusFromHash(false));
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  // ---------------------------------------------------------------- focus & glide

  focusOn(index: number): void {
    if (index < 0 || index >= this.data.count) return;
    this.focus = index;
    this.glide = { from: this.center.clone(), to: starPosition(this.data, index, new THREE.Vector3()), t0: performance.now() };
    this.candidatesDirty = true;
    this.markersDirty = true;
    this.hover = -1;
    this.computeRoute();
    this.updateInfo();
  }

  /** `#Sirius` deep links focus that star (or system) (instantly on load, gliding afterwards). */
  private focusFromHash(instant: boolean): void {
    const hash = decodeURIComponent(location.hash.slice(1)).toLowerCase();
    if (!hash) return;
    const find = (name: string) => this.data.findStar(name);
    let name = hash;
    // `#route=Sol>Wolf 359` sets a route and focuses its start.
    if (hash.startsWith('route=')) {
      const [a, b] = hash.slice(6).split('>').map(find);
      if (a === undefined || b === undefined || a < 0 || b < 0) return;
      // A route link puts you at A, looking at B.
      this.location = this.data.system[a];
      name = this.data.name(b).toLowerCase();
      // `?fly` autoplays the fly-through (shareable "watch the trip" links).
      if (new URLSearchParams(location.search).has('fly')) requestAnimationFrame(() => this.startFlight());
    }
    const i = find(name);
    if (i < 0) return;
    this.focusOn(i);
    if (instant && this.glide) {
      this.glide.t0 = -Infinity;
      this.stepGlide(performance.now());
    }
  }

  private stepGlide(now: number): void {
    if (!this.glide) return;
    const t = Math.min(1, (now - this.glide.t0) / GLIDE_MS);
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    this.tmp.lerpVectors(this.glide.from, this.glide.to, e);
    // Move camera by the same delta so the user's orbit angle and zoom are preserved (even mid-drag).
    this.camera.position.add(this.tmp2.subVectors(this.tmp, this.center));
    this.center.copy(this.tmp);
    this.controls.target.copy(this.center);
    this.markersDirty = true;
    if (t >= 1) this.glide = null;
  }

  // ---------------------------------------------------------------- per-frame

  private frame(now: number): void {
    if (this.flight) {
      this.flightFrame(now);
      return;
    }
    this.stepGlide(now);
    this.controls.update();
    const s = this.settings;
    const camDist = this.camera.position.distanceTo(this.controls.target);

    if (this.radarDirty) {
      this.radar.build(s.radarRadius, s.units, s.compass, s.rings, s.ringLabels);
      this.radarSpecs = this.radar.anchors.map((a) => ({ key: a.key, local: a.local, world: new THREE.Vector3(), text: a.text, sub: a.sub, cls: a.cls, fixed: true }));
      this.radarDirty = false;
    }
    this.radar.group.position.copy(this.center);
    this.radar.group.visible = s.overlays && s.disk;
    const tu = this.radar.territory;
    tu.uTerritory.value = s.territoryDisk && this.territory ? 1 : 0;
    if (tu.uTerritory.value) updateDiskSites(tu, this.territory, this.center, s.radarRadius);
    this.shells.group.visible = s.territoryShells && !!this.territory;
    this.shells.setOpacity(s.shellOpacity);

    if (this.markersDirty) {
      this.markers.build(this.data, this.center, {
        radius: s.radarRadius,
        magLimit: s.magLimit,
        focusIndex: this.focus,
        diskSize: s.diskSize,
        stems: s.overlays && s.stems,
        disks: s.overlays && s.disks,
        colour: s.colour,
        radial: s.overlays ? s.radial : 'off',
        owners: s.territoryTint ? this.owners : null,
      });
      this.markersDirty = false;
    }
    if (this.candidatesDirty) {
      this.buildStarLabels();
      this.candidatesDirty = false;
    }

    const u = this.stars.uniforms;
    u.uFocus.value.copy(this.center);
    u.uVisRadius.value = s.visibleRadius;
    u.uRadarRadius.value = s.radarRadius;
    u.uMagLimit.value = s.magLimit;
    u.uUseColor.value = s.colour ? 1 : 0;
    u.uUseLum.value = s.luminosity ? 1 : 0;
    u.uSizeScale.value = s.starSize;
    u.uCamDist.value = camDist;
    u.uNearFade.value = s.nearFade;
    u.uShowSol.value = s.showSol ? 1 : 0;
    u.uTerritoryTint.value = s.territoryTint && this.territory ? 1 : 0;
    this.markers.setView(camDist, s.nearFade);

    const showSolLine = s.showSol && this.data.system[this.focus] !== this.data.system[0];
    this.solLine.visible = showSolLine;
    if (showSolLine) {
      const a = this.solLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      a.setXYZ(0, this.center.x, this.center.y, this.center.z);
      a.setXYZ(1, this.solPos.x, this.solPos.y, this.solPos.z);
      a.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);
    this.updateLabels(camDist);
  }

  private depthOf(world: THREE.Vector3): number {
    return this.tmp.copy(world).applyMatrix4(this.camera.matrixWorldInverse).z * -1;
  }

  private buildStarLabels(): void {
    const s = this.settings;
    const d = this.data;
    const focusPos = starPosition(d, this.focus, new THREE.Vector3());
    const focusSys = d.system[this.focus];
    const r2 = s.labelRadius * s.labelRadius;
    const items: { spec: LabelSpec & { star: number }; appMag: number }[] = [];
    const p = new THREE.Vector3();

    d.systems.forEach((sys, si) => {
      const star = si === focusSys ? this.focus : sys.primary;
      starPosition(d, star, p);
      const dist = p.distanceTo(focusPos);
      if (si !== focusSys && (dist * dist > r2 || d.absmag[star] > s.magLimit)) return;
      const isFocus = si === focusSys;
      const multi = sys.members.length > 1 ? ` (${sys.members.length})` : '';
      // Apparent magnitude as seen from the focus decides who wins when labels collide.
      const appMag = isFocus ? -100 : d.absmag[star] + 5 * Math.log10(Math.max(dist, 0.01) / 10);
      items.push({
        appMag,
        spec: {
          key: `sys-${si}`,
          star,
          world: p.clone(),
          text: (isFocus && sys.members.length > 1 && !this.lore?.entries.get(si)?.name ? d.name(this.focus) : this.sysName(si)) + (isFocus ? '' : multi),
          sub: isFocus ? (sys.members.length > 1 ? this.sysName(si) + multi : undefined) : s.labelDistances ? formatDistance(dist, s.units) : undefined,
          cls: isFocus ? 'star focus' : 'star',
        },
      });
    });
    items.sort((a, b) => a.appMag - b.appMag);
    this.starSpecs = items.map((i) => i.spec);
    this.buildLoreSpecs();
  }

  /** Labels for clusters (at their centre) and distant landmarks (direction markers at the map edge). */
  private buildFeatureSpecs(): void {
    const s = this.settings;
    const sol = this.solPos;
    const edge = this.data.maxDist * 0.98;
    this.featureSpecs = FEATURES.map((f, k) => {
      const pos = featurePosition(f);
      const far = f.dist > this.data.maxDist;
      if (far) pos.sub(sol).setLength(edge).add(sol);
      return {
        key: `feature-${k}`,
        world: pos,
        text: far ? `${f.name} ➚` : f.name,
        sub: `${f.kind} · ${formatDistance(f.dist, s.units)}${far ? ' (beyond map)' : ''}`,
        cls: far ? 'feature far' : 'feature',
        fixed: true,
        centred: true,
        far,
      };
    });
  }

  /** Display name for a system: the lore rename if any, else the catalogue name. */
  private sysName(sys: number): string {
    return this.lore?.entries.get(sys)?.name || this.data.systems[sys].name;
  }

  private buildLoreSpecs(): void {
    this.loreSpecs = [];
    this.loreStars.clear();
    const pack = this.lore;
    if (!pack) return;
    const d = this.data;
    const focusPos = starPosition(d, this.focus, new THREE.Vector3());
    for (const e of pack.entries.values()) {
      const star = d.systems[e.system].primary;
      const pos = starPosition(d, star, new THREE.Vector3());
      this.loreStars.add(star);
      this.loreSpecs.push({
        key: `lore-${e.system}`,
        star,
        world: pos,
        text: this.sysName(e.system),
        sub: d.system[this.focus] === e.system || !this.settings.labelDistances ? undefined : formatDistance(pos.distanceTo(focusPos), this.settings.units),
        cls: 'star lore',
        color: entryColor(pack, e),
        fixed: true,
        centred: false,
      });
    }
  }

  private updateLabels(camDist: number): void {
    const s = this.settings;
    for (const r of this.radarSpecs) r.world.copy(r.local).add(this.center);
    for (const spec of this.starSpecs) {
      spec.alpha = spec.star === this.focus ? 1 : nearAlpha(this.depthOf(spec.world), camDist, s.nearFade);
      spec.cls = spec.star === this.focus ? 'star focus' : spec.star === this.hover || this.data.system[this.hover] === this.data.system[spec.star] ? 'star hovered' : 'star';
    }
    const d = this.data;
    const solSys = d.system[0];
    const showSol = s.showSol && d.system[this.focus] !== solSys;
    const onRoute = new Set(this.routeOutcome?.ok ? this.routeOutcome.route.systems : []);
    const loreSys = new Set<number>();
    const loreSpecs: LabelSpec[] = [];
    if (s.loreHighlights) {
      for (const spec of this.loreSpecs) {
        const sys = d.system[spec.star];
        if (onRoute.has(sys) || spec.world.distanceTo(this.center) > s.visibleRadius) continue;
        spec.alpha = spec.star === this.focus ? 1 : Math.max(0.35, nearAlpha(this.depthOf(spec.world), camDist, s.nearFade));
        loreSys.add(sys);
        loreSpecs.push(spec);
      }
    }
    const featureSpecs = this.featureSpecs.filter((f) => (f.far ? s.landmarks : s.features));
    const specs: LabelSpec[] = [...(s.overlays && s.disk ? this.radarSpecs : []), ...this.routeSpecs, ...loreSpecs, ...featureSpecs];
    this.featureRings.group.visible = s.features;
    this.featureRings.face(this.camera);
    const starSpecs = this.starSpecs.filter((x) => {
      const sys = d.system[x.star];
      if (loreSys.has(sys)) return false;
      return x.star === this.focus || (s.overlays && !onRoute.has(sys) && !(showSol && sys === solSys));
    });
    if (showSol && !onRoute.has(solSys)) {
      const solDist = formatDistance(this.solPos.distanceTo(starPosition(d, this.focus, this.tmp2)), s.units);
      this.solSpec.sub = s.labelDistances ? solDist : undefined;
      this.solPointer.dataset.dist = solDist;
      specs.push(this.solSpec);
    }
    this.labels.update([...specs, ...starSpecs], this.camera, this.width, this.height, s.maxLabels);
    this.updateSolPointer(showSol);
    this.placeRing(this.focusRing, this.focus);
    this.placeRing(this.hoverRing, this.hover);
  }

  /** Edge-of-screen pointer towards Sol when it is off-screen or behind the camera. */
  private updateSolPointer(show: boolean): void {
    const el = this.solPointer;
    const behind = this.depthOf(this.solPos) <= 0;
    const v = this.tmp.copy(this.solPos).project(this.camera);
    let dx = v.x, dy = v.y;
    if (!show || (!behind && Math.abs(dx) <= 1 && Math.abs(dy) <= 1)) {
      el.style.display = 'none';
      return;
    }
    if (behind) { dx = -dx; dy = -dy; }
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) dy = -1;
    // Push the point out along its direction until it sits on an inset screen rectangle.
    const mx = 1 - 70 / (this.width / 2), my = 1 - 40 / (this.height / 2);
    const k = 1 / Math.max(Math.abs(dx) / mx, Math.abs(dy) / my);
    const sx = (dx * k * 0.5 + 0.5) * this.width, sy = (-dy * k * 0.5 + 0.5) * this.height;
    const angle = Math.atan2(-dy, dx);
    el.style.display = '';
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
    (el.firstElementChild as HTMLElement).style.transform = `rotate(${angle.toFixed(3)}rad)`;
    (el.lastElementChild as HTMLElement).textContent = `Sol ${el.dataset.dist ?? ''}`;
  }

  private makeRing(cls: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = cls;
    el.style.display = 'none';
    labelsEl.appendChild(el);
    return el;
  }

  private placeRing(el: HTMLDivElement, star: number): void {
    if (star < 0) {
      el.style.display = 'none';
      return;
    }
    const v = starPosition(this.data, star, this.tmp).project(this.camera);
    if (v.z > 1) {
      el.style.display = 'none';
      return;
    }
    el.style.display = '';
    el.style.transform = `translate3d(${((v.x * 0.5 + 0.5) * this.width).toFixed(1)}px, ${((-v.y * 0.5 + 0.5) * this.height).toFixed(1)}px, 0)`;
  }

  // ---------------------------------------------------------------- input

  /** Nearest selectable star to a screen point, within `radius` px; -1 if none. */
  private pick(clientX: number, clientY: number, radius: number): number {
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left, my = clientY - rect.top;
    const camDist = this.camera.position.distanceTo(this.controls.target);
    let best = -1, bestD = radius * radius;
    const v = new THREE.Vector3();
    const extra = [...this.routeStars];
    if (this.settings.loreHighlights) {
      for (const i of this.loreStars) if (starPosition(this.data, i, v).distanceTo(this.center) <= this.settings.visibleRadius) extra.push(i);
    }
    const candidates = extra.length ? [...this.markers.selectable, ...extra] : this.markers.selectable;
    for (const i of candidates) {
      starPosition(this.data, i, v);
      if (nearAlpha(this.depthOf(v), camDist, this.settings.nearFade) < 0.3) continue;
      v.project(this.camera);
      if (v.z > 1) continue;
      const dx = (v.x * 0.5 + 0.5) * this.width - mx, dy = (-v.y * 0.5 + 0.5) * this.height - my;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD) { bestD = d2; best = i; }
    }
    return best;
  }

  private bindPointer(): void {
    let down: { x: number; y: number; t: number; id: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.isPrimary) down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
    });
    canvas.addEventListener('pointerup', (e) => {
      if (!down || e.pointerId !== down.id) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const quick = performance.now() - down.t < 500;
      down = null;
      if (moved > 6 || !quick) return;
      const hit = this.pick(e.clientX, e.clientY, e.pointerType === 'touch' ? 28 : 14);
      if (hit >= 0 && hit !== this.focus) this.focusOn(hit);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      this.hover = this.pick(e.clientX, e.clientY, 14);
      canvas.style.cursor = this.hover >= 0 ? 'pointer' : '';
    });
    canvas.addEventListener('pointerleave', () => { this.hover = -1; });
    // Double-click: move the current location there (the first click already focused it).
    canvas.addEventListener('dblclick', (e) => {
      const hit = this.pick(e.clientX, e.clientY, 14);
      const target = hit >= 0 ? hit : this.focus;
      if (hit >= 0 && hit !== this.focus) this.focusOn(hit);
      this.setLocation(this.data.system[target]);
    });
  }

  private bindKeys(): void {
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'Escape' && this.flight) { this.endFlight(false); return; }
      if (e.key === 'f' || e.key === 'F') { if (this.flight) this.endFlight(false); else this.startFlight(); }
      if (e.key === 'h' || e.key === 'H') this.gui.show(this.gui._hidden);
      if (e.key === 'o' || e.key === 'O') {
        this.settings.overlays = !this.settings.overlays;
        this.markersDirty = true;
        this.gui.controllersRecursive().forEach((c) => c.updateDisplay());
      }
      if (e.key === 'Home' || e.key === 's' || e.key === 'S') this.focusOn(0);
      if (e.key === 'm' || e.key === 'M') this.setLocation(this.data.system[this.focus]);
      if (e.key === '/') {
        e.preventDefault();
        (document.getElementById('search-input') as HTMLInputElement).focus();
      }
    });
  }

  private bindSearch(): void {
    const input = document.getElementById('search-input') as HTMLInputElement;
    const list = document.getElementById('search-results') as HTMLUListElement;
    const lower: string[] = [];
    for (let i = 0; i < this.data.nNamed; i++) lower.push(this.data.name(i).toLowerCase());
    const solPos = starPosition(this.data, 0, new THREE.Vector3());
    let results: number[] = [];

    const render = () => {
      const q = input.value.trim().toLowerCase();
      list.replaceChildren();
      results = [];
      if (!q) return;
      const starts: number[] = [], contains: number[] = [];
      for (let i = 0; i < lower.length && starts.length < 10; i++) {
        const k = lower[i].indexOf(q);
        if (k === 0) starts.push(i);
        else if (k > 0 && contains.length < 10) contains.push(i);
      }
      // Gaia-only stars are searchable by id ("gaia 4472…" or just the digits).
      const digits = q.replace(/^gaia(\s*dr3)?\s*/, '');
      if (starts.length + contains.length < 8 && /^\d{4,}$/.test(digits)) {
        const gaia = this.data.gaiaNames();
        for (let k = 0; k < gaia.length && starts.length < 10; k++) {
          if (gaia[k].startsWith(digits, 9)) starts.push(this.data.nNamed + k);
        }
      }
      const renamed: number[] = [];
      if (this.lore) {
        for (const e of this.lore.entries.values()) {
          if (e.name && e.name.toLowerCase().includes(q)) renamed.push(this.data.systems[e.system].primary);
        }
      }
      results = [...new Set([...renamed, ...starts, ...contains])].slice(0, 8);
      const p = new THREE.Vector3();
      for (const i of results) {
        const li = document.createElement('li');
        const name = document.createElement('span');
        const alias = this.lore?.entries.get(this.data.system[i])?.name;
        name.textContent = alias ? `${alias} (${this.data.name(i)})` : this.data.name(i);
        const dist = document.createElement('span');
        dist.className = 'sub';
        dist.textContent = formatDistance(starPosition(this.data, i, p).distanceTo(solPos), this.settings.units);
        li.append(name, dist);
        li.addEventListener('pointerdown', (e) => { e.preventDefault(); choose(i); });
        list.appendChild(li);
      }
    };
    const choose = (i: number) => {
      this.focusOn(i);
      input.value = '';
      render();
      input.blur();
    };
    input.addEventListener('input', render);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && results.length) choose(results[0]);
      if (e.key === 'Escape') { input.value = ''; render(); input.blur(); }
    });
  }

  // ---------------------------------------------------------------- UI

  private buildGui(): GUI {
    const s = this.settings;
    const gui = new GUI({ title: 'Options' });
    const markers = () => { this.markersDirty = true; };
    const labels = () => { this.candidatesDirty = true; };
    const radar = () => { this.radarDirty = true; this.markersDirty = true; };
    const maxR = Math.max(1, this.data.maxDist);

    gui.add(s, 'overlays').name('Show overlays (O)').onChange(markers);
    gui.add(s, 'showSol').name('Always show Sol');

    const display = gui.addFolder('Display');
    display.add(s, 'colour').name('Colour').onChange(markers);
    display.add(s, 'luminosity').name('Size by luminosity');
    display.add(s, 'starSize', 0.2, 4, 0.05).name('Star size');
    display.add(s, 'nearFade', 0, 1, 0.01).name('Near-camera fade');
    display.add(s, 'units', { Parsecs: 'pc', 'Light years': 'ly' }).name('Units').onChange(() => { radar(); labels(); this.updateInfo(); this.buildFeatureSpecs(); this.applyRoute(); });
    display.add(s, 'labelDistances').name('Distances on labels').onChange(() => { labels(); this.applyRoute(); });
    display.add(s, 'features').name('Clusters');
    display.add(s, 'landmarks').name('Distant landmarks');

    const range = gui.addFolder('Range (pc)');
    // "Scale all" multiplies each range's base value, so ratios survive and moving it back undoes it
    // even after clamping. Editing an individual slider updates its base.
    type RangeKey = 'visibleRadius' | 'radarRadius' | 'labelRadius';
    const limits: Record<RangeKey, [number, number]> = { visibleRadius: [1, maxR], radarRadius: [1, Math.min(50, maxR)], labelRadius: [1, Math.min(50, maxR)] };
    const base: Record<RangeKey, number> = { visibleRadius: s.visibleRadius, radarRadius: s.radarRadius, labelRadius: s.labelRadius };
    const master = { scale: 1 };
    const ctrls = {} as Record<RangeKey, Controller>;
    range.add(master, 'scale', 0.2, 5, 0.01).name('Scale all').onChange(() => {
      const oldRadar = s.radarRadius;
      for (const k of Object.keys(base) as RangeKey[]) {
        s[k] = THREE.MathUtils.clamp(base[k] * master.scale, ...limits[k]);
        ctrls[k].updateDisplay();
      }
      // Zoom with the radar so the view stays framed.
      const f = s.radarRadius / oldRadar;
      this.camera.position.sub(this.controls.target).multiplyScalar(f).add(this.controls.target);
      radar();
      labels();
    });
    const rangeCtrl = (k: RangeKey, name: string, after?: () => void) => {
      ctrls[k] = range.add(s, k, ...limits[k], 0.5).name(name).onChange((v: number) => { base[k] = v / master.scale; after?.(); });
    };
    rangeCtrl('visibleRadius', 'Visible stars');
    rangeCtrl('radarRadius', 'Radar & lines', radar);
    rangeCtrl('labelRadius', 'Labels', labels);
    range.add(s, 'maxLabels', 0, 200, 1).name('Max labels');
    range.add(s, 'magLimit', -5, 20, 0.1).name('Abs. mag limit').onChange(() => { markers(); labels(); });

    const r = gui.addFolder('Radar');
    r.add(s, 'disk').name('Compass disk');
    r.add(s, 'compass', { Names: 'names', Degrees: 'degrees', Off: 'off' }).name('Compass').onChange(radar);
    r.add(s, 'rings').name('Distance rings').onChange(radar);
    r.add(s, 'ringLabels').name('Ring labels').onChange(radar);
    r.add(s, 'stems').name('Stems & feet').onChange(markers);
    r.add(s, 'disks').name('Star disks').onChange(markers);
    r.add(s, 'diskSize', 0.2, 3, 0.05).name('Disk size').onChange(markers);
    r.add(s, 'radial', { Off: 'off', 'Along plane': 'plane', 'Direct to star': 'direct' }).name('Radial lines').onChange(markers);

    const rt = gui.addFolder('Routing');
    const reroute = () => this.computeRoute();
    rt.add(s, 'maxJump', 0.5, 10, 0.1).name('Max jump (pc)').onFinishChange(reroute);
    rt.add(s, 'clearance', 0, 2, 0.05).name('Star clearance (pc)').onFinishChange(reroute);
    rt.add(s, 'clearanceScale', { 'Scale with mass': 'mass', 'Scale with √mass': 'sqrt', 'Same for all': 'none' }).name('Clearance').onChange(reroute);
    rt.add(s, 'prefer', { 'Shortest distance': 'distance', 'Fewest jumps': 'jumps' }).name('Prefer').onChange(reroute);
    rt.add(s, 'autoRoute').name('Plot route to focus').onChange(reroute);
    rt.add({ move: () => this.setLocation(this.data.system[this.focus]) }, 'move').name('Move here (M / double-click)');

    const fly = gui.addFolder('Fly-through');
    fly.add({ go: () => this.startFlight() }, 'go').name('▶ Fly route (F)');
    fly.add(s, 'flyBeta', 0, 0.995, 0.005).name('Speed (fraction of c)');
    fly.add(s, 'flyLegSeconds', 1, 10, 0.5).name('Seconds per leg');
    fly.add(s, 'aberration').name('Aberration');
    fly.add(s, 'doppler').name('Doppler shift & beaming');
    fly.add(s, 'streaks').name('Warp streaks');
    fly.add(s, 'streakLength', 0.1, 4, 0.05).name('Streak length');

    const lore = gui.addFolder('Lore');
    lore.add(s, 'loreHighlights').name('Highlight lore systems');
    lore.add({ help: () => (document.getElementById('lore-help') as HTMLDialogElement).showModal() }, 'help').name('Lore format help…');
    lore.add({ load: () => this.pickLoreFile() }, 'load').name('Load lore file…');
    lore.add({ tpl: () => this.downloadTemplate() }, 'tpl').name('Download template');
    lore.add({ clear: () => this.clearLoadedLore() }, 'clear').name('Clear loaded lore');
    lore.close();

    const terr = gui.addFolder('Territory');
    const reTerr = () => this.rebuildTerritory();
    const legend = () => { this.markersDirty = true; this.renderLegend(); };
    terr.add(s, 'territoryReach', 0.5, 15, 0.5).name('Reach per influence (pc)').onFinishChange(reTerr);
    terr.add(s, 'territoryTint').name('(i) Tint stars').onChange(legend);
    terr.add(s, 'territoryDisk').name('(ii) Slice on disk').onChange(legend);
    terr.add(s, 'territoryShells').name('(iii) 3D borders').onChange(legend);
    terr.add(s, 'shellOpacity', 0.05, 1, 0.05).name('Border opacity');
    terr.close();

    gui.add({ sol: () => this.focusOn(0) }, 'sol').name('Return to Sol (S)');
    gui.close(); // start minimised
    return gui;
  }

  private updateInfo(): void {
    const d = this.data;
    const i = this.focus;
    const s = this.settings;
    const sys = d.systems[d.system[i]];
    const fromSol = starPosition(d, i, this.tmp).distanceTo(starPosition(d, 0, this.tmp2));
    const L = luminosity(d.absmag[i]);
    const rows: [string, string][] = [];
    if (sys.members.length > 1) rows.push(['System', `${this.sysName(d.system[i])} (${sys.members.length} stars)`]);
    if (d.spect(i)) rows.push(['Spectral type', d.spect(i)]);
    else if (d.kind[i] === 1) rows.push(['Type', 'White dwarf (candidate)']);
    else if (d.kind[i] === 2) rows.push(['Type', 'Brown dwarf (likely)']);
    rows.push(['Abs. magnitude', d.absmag[i].toFixed(2)]);
    rows.push(['Luminosity', `${L < 0.01 ? L.toExponential(1) : L.toPrecision(3)} L☉`]);
    if (i !== 0) rows.push(['From Sol', formatDistance(fromSol, s.units)]);
    if (this.location === d.system[i]) rows.push(['Location', 'You are here']);
    const owner = this.territory?.ownerOfStar[i] ?? -1;
    if (owner >= 0) {
      const claimed = this.territory!.sites.some((x) => x.system === d.system[i]);
      rows.push(['Faction', `${this.territory!.factions[owner].name}${claimed ? '' : ' (territory)'}`]);
    }

    infoEl.replaceChildren();
    const entry = this.lore?.entries.get(d.system[i]);
    const h = document.createElement('h2');
    h.textContent = entry?.name || d.name(i);
    infoEl.appendChild(h);
    if (entry?.name) rows.unshift(['Catalogue name', d.name(i)]);
    const dl = document.createElement('dl');
    for (const [k, v] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      dl.append(dt, dd);
    }
    infoEl.appendChild(dl);
    const buttons = document.createElement('div');
    buttons.className = 'buttons';
    const button = (text: string, onClick: () => void) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.addEventListener('click', onClick);
      buttons.appendChild(b);
    };
    if (i !== 0) button('Return to Sol', () => this.focusOn(0));
    const sysIdx = d.system[i];
    if (this.location !== sysIdx) button('Move here', () => this.setLocation(sysIdx));
    infoEl.appendChild(buttons);
    this.renderLorePanel();
  }

  private renderLorePanel(): void {
    const pack = this.lore;
    const entry = pack?.entries.get(this.data.system[this.focus]);
    loreEl.hidden = !entry;
    loreEl.replaceChildren();
    if (!pack || !entry) return;
    const tags = document.createElement('div');
    tags.className = 'tags';
    for (const t of entry.tags) {
      const chip = document.createElement('span');
      chip.className = 'tag';
      chip.textContent = t;
      chip.style.setProperty('--c', pack.tagColors.get(t) ?? '');
      tags.appendChild(chip);
    }
    if (pack.title) {
      const src = document.createElement('div');
      src.className = 'source';
      src.textContent = pack.title;
      loreEl.appendChild(src);
    }
    if (entry.tags.length) loreEl.appendChild(tags);
    const body = document.createElement('div');
    body.className = 'body';
    body.innerHTML = entry.html; // sanitised by DOMPurify in parseLore
    loreEl.appendChild(body);
  }

  // ---------------------------------------------------------------- lore

  private async initLore(): Promise<void> {
    const saved = loadSavedLoreText();
    if (saved) {
      this.applyLore(saved.text, saved.source, false);
      return;
    }
    const bundled = await fetchBundledLore();
    if (bundled) this.applyLore(bundled, 'lore/lore.md', false);
  }

  private applyLore(text: string | null, source: string, announce: boolean): void {
    const d = this.data;
    this.lore = text ? parseLore(text, d, source) : null;
    const stars: number[] = [];
    if (this.lore) for (const sys of this.lore.entries.keys()) stars.push(...d.systems[sys].members);
    this.stars.setHighlighted(stars);
    this.rebuildTerritory();
    this.candidatesDirty = true;
    this.computeRoute();
    this.updateInfo();
    if (announce && this.lore) {
      const n = this.lore.entries.size;
      const miss = this.lore.unmatched;
      this.toast(`Loaded ${this.lore.title ?? source}: ${n} system${n === 1 ? '' : 's'}` +
        (miss.length ? ` · not found: ${miss.slice(0, 5).join(', ')}${miss.length > 5 ? '…' : ''}` : ''));
    }
  }

  private loadLoreFile(file: File): void {
    void file.text().then((text) => {
      saveLoreText(text, file.name);
      this.applyLore(text, file.name, true);
    });
  }

  private pickLoreFile(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.md,.markdown,.txt,text/markdown,text/plain';
    input.addEventListener('change', () => { if (input.files?.[0]) this.loadLoreFile(input.files[0]); });
    input.click();
  }

  private bindLoreDrop(): void {
    window.addEventListener('dragover', (e) => { e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file) this.loadLoreFile(file);
    });
  }

  private clearLoadedLore(): void {
    saveLoreText(null);
    this.applyLore(null, '', false);
    void this.initLore();
    this.toast('Cleared loaded lore');
  }

  private downloadTemplate(): void {
    const d = this.data;
    const focusPos = starPosition(d, this.focus, new THREE.Vector3());
    const p = new THREE.Vector3();
    const nearest = d.systems
      .map((sys, si) => ({ si, dist: starPosition(d, sys.primary, p).distanceTo(focusPos) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 15)
      .map((x) => x.si);
    const blob = new Blob([loreTemplate(d, nearest)], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'lore.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /** Recompute faction ownership, star tints, shells and the legend from the lore pack. */
  private rebuildTerritory(): void {
    const s = this.settings;
    this.territory = buildTerritory(this.data, this.lore, s.territoryReach);
    this.owners = this.territory ? ownerColors(this.data, this.territory) : null;
    this.stars.setOwners(this.owners ?? new Float32Array(this.data.count * 4));
    this.shells.build(this.territory);
    this.markersDirty = true;
    this.renderLegend();
  }

  private renderLegend(): void {
    const t = this.territory;
    const s = this.settings;
    legendEl.replaceChildren();
    legendEl.hidden = !t || !(s.territoryTint || s.territoryDisk || s.territoryShells);
    if (!t || legendEl.hidden) return;
    const h = document.createElement('h3');
    h.textContent = 'Factions';
    legendEl.appendChild(h);
    t.factions.forEach((f, k) => {
      const claimed = t.sites.filter((x) => x.faction === k).length;
      if (!claimed) return;
      const row = document.createElement('div');
      row.className = 'faction';
      row.style.setProperty('--c', `#${f.color.getHexString()}`);
      row.textContent = f.name;
      const n = document.createElement('span');
      n.className = 'sub';
      n.textContent = `${claimed} system${claimed === 1 ? '' : 's'}`;
      row.appendChild(n);
      legendEl.appendChild(row);
    });
  }

  private toast(msg: string): void {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 4500);
  }

  // ---------------------------------------------------------------- fly-through

  private startFlight(): void {
    const o = this.routeOutcome;
    if (!o?.ok || o.route.systems.length < 2) {
      this.toast('Plan a route first: focus a star, “Route from here”, then “Route to here”.');
      return;
    }
    const d = this.data;
    this.flightSystems = o.route.systems;
    this.flightLegs = o.route.legs;
    const points = o.route.systems.map((sys) => starPosition(d, d.systems[sys].primary, new THREE.Vector3()));
    this.glide = null;
    this.controls.enabled = false;
    // ?flyAt=<seconds> starts part-way through (handy for screenshots and previews).
    const skip = Number(new URLSearchParams(location.search).get('flyAt')) || 0;
    this.flight = new Flight(points, this.settings.flyLegSeconds, this.camera.quaternion.clone(), this.camera.position.clone(), performance.now() - skip * 1000);
    this.radar.group.visible = false;
    this.markers.group.visible = false;
    this.solLine.visible = false;
    if (this.routeLine) this.routeLine.visible = false;
    this.labels.update([], this.camera, this.width, this.height, 0);
    for (const el of [this.solPointer, this.focusRing, this.hoverRing]) el.style.display = 'none';
    document.body.classList.add('flying');
    hudEl.replaceChildren();
    hudEl.hidden = false;
  }

  private endFlight(arrived: boolean): void {
    const f = this.flight;
    if (!f) return;
    const last = f.update(performance.now());
    const leg = last.leg;
    const dir = last.direction.clone();
    this.flight = null;
    const all = [this.stars.uniforms, this.streaks.material.uniforms];
    for (const u of all) u.uRel.value = 0;
    this.streaks.mesh.visible = false;
    this.markers.group.visible = true;
    if (this.routeLine) this.routeLine.visible = true;
    this.controls.enabled = true;
    document.body.classList.remove('flying');
    hudEl.hidden = true;

    // Settle into orbit around where we stopped, looking the way we were flying.
    const d = this.data;
    // Arriving (or stopping part-way) moves the current location to the last system reached.
    const sys = this.flightSystems[arrived ? this.flightSystems.length - 1 : leg];
    this.focus = d.systems[sys].primary;
    this.setLocation(sys);
    starPosition(d, this.focus, this.center);
    this.controls.target.copy(this.center);
    const back = dir.multiplyScalar(-1).add(new THREE.Vector3(0, 0.5, 0)).normalize();
    this.camera.position.copy(this.center).addScaledVector(back, this.settings.radarRadius * 2.2);
    this.controls.update();
    this.markersDirty = this.candidatesDirty = true;
    this.updateInfo();
  }

  private flightFrame(now: number): void {
    const s = this.settings;
    const pose = this.flight!.update(now);
    this.camera.position.copy(pose.position);
    this.camera.quaternion.copy(pose.quaternion);
    this.camera.updateMatrixWorld();

    const beta = s.flyBeta * pose.speed;
    for (const u of [this.stars.uniforms, this.streaks.material.uniforms]) {
      u.uRel.value = 1;
      u.uCamPos.value.copy(pose.position);
      u.uVel.value.copy(pose.direction);
      u.uBeta.value = beta;
      u.uAberration.value = s.aberration ? 1 : 0;
      u.uDoppler.value = s.doppler ? 1 : 0;
    }
    const u = this.stars.uniforms;
    u.uFocus.value.copy(pose.position);
    u.uNearFade.value = 0;
    u.uTerritoryTint.value = 0;
    this.shells.group.visible = false;
    u.uVisRadius.value = s.visibleRadius;
    u.uRadarRadius.value = s.visibleRadius; // no radar dimming in flight
    u.uMagLimit.value = s.magLimit;
    u.uUseColor.value = s.colour ? 1 : 0;
    u.uUseLum.value = s.luminosity ? 1 : 0;
    u.uSizeScale.value = s.starSize;
    const su = this.streaks.material.uniforms;
    su.uStreak.value = s.streakLength * 2.5 * pose.speed * pose.speed * Math.max(0.3, s.flyBeta);
    su.uRange.value = Math.min(s.visibleRadius, 30);
    this.streaks.mesh.visible = s.streaks && pose.speed > 0.02;

    this.renderer.render(this.scene, this.camera);
    this.updateHud(pose.leg, beta);
    if (pose.done) this.endFlight(true);
  }

  private updateHud(leg: number, beta: number): void {
    const s = this.settings;
    const d = this.data;
    const legs = this.flightLegs;
    const from = this.sysName(this.flightSystems[leg]);
    const to = this.sysName(this.flightSystems[leg + 1]);
    const cruise = Math.max(1e-3, s.flyBeta);
    const gamma = (b: number) => 1 / Math.sqrt(1 - b * b);
    const years = (pc: number) => (pc * PC_TO_LY) / cruise; // observer frame, ignoring acceleration
    const legYears = years(legs[leg]);
    const totalYears = years(legs.reduce((a, b) => a + b, 0));
    void d;
    // Built once per flight so the Stop button isn't replaced mid-click; only text changes per frame.
    if (!hudEl.firstChild) {
      for (const cls of ['leg', 'speed', 'time']) {
        const div = document.createElement('div');
        div.className = cls;
        hudEl.appendChild(div);
      }
      const stop = document.createElement('button');
      stop.textContent = 'Stop (Esc)';
      stop.addEventListener('click', () => this.endFlight(false));
      hudEl.appendChild(stop);
    }
    const [legEl, speedEl, timeEl] = Array.from(hudEl.children) as HTMLElement[];
    const set = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };
    set(legEl, `Leg ${leg + 1}/${legs.length}: ${from} → ${to} · ${formatDistance(legs[leg], s.units)}`);
    set(speedEl, `β ${beta.toFixed(3)} · γ ${gamma(beta).toFixed(2)}`);
    set(timeEl, `At ${cruise.toFixed(3)}c: leg ${legYears.toFixed(1)} y (ship ${(legYears / gamma(cruise)).toFixed(1)} y) · route ${totalYears.toFixed(1)} y (ship ${(totalYears / gamma(cruise)).toFixed(1)} y)`);
  }

  // ---------------------------------------------------------------- location & routing

  /** Move the player's current location (persisted per browser). */
  private setLocation(sys: number): void {
    this.location = sys;
    try { localStorage.setItem(LOCATION_KEY, this.data.name(this.data.systems[sys].primary)); } catch { /* no storage */ }
    this.computeRoute();
    this.updateInfo();
  }

  private routeOptions() {
    const s = this.settings;
    return { maxJump: s.maxJump, clearance: s.clearance, scale: s.clearanceScale, prefer: s.prefer };
  }

  /** Route from the current location to the focused system, computed in the worker. */
  private computeRoute(): void {
    const from = this.location;
    const to = this.data.system[this.focus];
    if (!this.settings.autoRoute || from === to) {
      this.routeOutcome = null;
      this.routePending = false;
      this.applyRoute();
      return;
    }
    this.routePending = true;
    this.renderRoutePanel();
    void this.router.route(from, to, this.routeOptions()).then((outcome) => {
      if (!outcome) return; // superseded by a newer request
      this.routeOutcome = outcome;
      this.routePending = false;
      this.applyRoute();
    });
  }

  /** Rebuild the route line, waypoint labels and panel from routeOutcome. */
  private applyRoute(): void {
    const s = this.settings;
    const d = this.data;
    if (this.routeLine) {
      this.scene.remove(this.routeLine);
      this.routeLine.geometry.dispose();
      this.routeLine = null;
    }
    this.routeSpecs = [];
    this.routeStars.clear();
    // The current location is always labelled, with or without a route.
    const route = this.routeOutcome?.ok ? this.routeOutcome.route : null;
    const systems = route ? route.systems : [this.location];
    const pts: number[] = [];
    systems.forEach((sys, k) => {
      const star = d.systems[sys].primary;
      const pos = starPosition(d, star, new THREE.Vector3());
      pts.push(pos.x, pos.y, pos.z);
      this.routeStars.add(star);
      const leg = route && k > 0 ? `${k}${s.labelDistances ? `: +${formatDistance(route.legs[k - 1], s.units)}` : ''}` : '';
      this.routeSpecs.push({
        key: `route-${sys}`,
        world: pos,
        text: this.sysName(sys),
        sub: k === 0 ? 'you are here' : leg,
        cls: k === 0 ? 'star route location' : 'star route',
        fixed: true,
        centred: false,
      });
    });
    if (route && pts.length >= 6) {
      const g = new LineGeometry();
      g.setPositions(pts);
      this.routeLine = new Line2(g, this.routeMat);
      this.routeLine.renderOrder = 5;
      this.routeLine.frustumCulled = false;
      this.routeLine.visible = !this.flight; // can be recomputed mid-flight (e.g. lore finishing loading)
      this.scene.add(this.routeLine);
    }
    this.renderRoutePanel();
  }

  private renderRoutePanel(): void {
    const d = this.data;
    const s = this.settings;
    routeEl.replaceChildren();
    routeEl.hidden = false;

    const h = document.createElement('h3');
    h.textContent = 'Route';
    routeEl.appendChild(h);
    const line = (text: string, cls = '') => {
      const p = document.createElement('p');
      p.className = cls;
      p.textContent = text;
      routeEl.appendChild(p);
    };
    const here = this.sysName(this.location);
    const target = d.system[this.focus];
    if (target === this.location) {
      line(`You are at ${here}.`, 'ends');
      line('Click a star to plot a route; double-click it (or “Move here”) to relocate.', 'hint');
      return;
    }
    line(`${here} → ${this.sysName(target)}`, 'ends');
    if (!s.autoRoute) { line('Route plotting is off (Options → Routing).', 'hint'); return; }
    if (this.routePending) { line('Plotting route…', 'hint'); return; }
    const o = this.routeOutcome;
    if (!o) return;
    if (!o.ok) { line(o.reason, 'error'); return; }
    const r = o.route;
    line(`${r.legs.length} jump${r.legs.length === 1 ? '' : 's'} · ${formatDistance(r.total, s.units)} · longest ${formatDistance(Math.max(...r.legs), s.units)}`, 'summary');
    const ol = document.createElement('ol');
    r.systems.forEach((sys, k) => {
      const li = document.createElement('li');
      const n = document.createElement('span');
      n.textContent = this.sysName(sys);
      li.appendChild(n);
      if (k > 0) {
        const dist = document.createElement('span');
        dist.className = 'sub';
        dist.textContent = `+${formatDistance(r.legs[k - 1], s.units)}`;
        li.appendChild(dist);
      }
      li.addEventListener('click', () => this.focusOn(d.systems[sys].primary));
      ol.appendChild(li);
    });
    routeEl.appendChild(ol);
    const fly = document.createElement('button');
    fly.className = 'fly';
    fly.textContent = '▶ Fly route';
    fly.addEventListener('click', () => this.startFlight());
    routeEl.appendChild(fly);
  }

  private resize(): void {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.routeMat.resolution.set(this.width, this.height);
    const u = this.stars.uniforms;
    u.uPixelRatio.value = pr;
    u.uViewScale.value = (this.height * pr) / (2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2));
  }
}

start();
