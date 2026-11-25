import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import GUI, { type Controller } from 'lil-gui';
import type { RouteOutcome } from './route';
import { Router } from './router';
import { FEATURES, FeatureRings, featurePosition } from './features';
import { isHabitableDwarf, loadStars, luminosity, starPosition, type Planet, type StarData } from './data';
import { StarField } from './stars';
import { loadSky, SkyField } from './sky';
import { PlanetRings } from './planets';
import { Radar } from './radar';
import { Markers } from './markers';
import { LabelLayer, type LabelSpec } from './labels';
import { defaultSettings, formatDistance, fullDrawRadius, loadSavedSettings, saveSettings, nearAlpha, PC_TO_LY, type Settings } from './settings';
import {
  entryColor, fetchBundledLore, fetchLoreManifest, loadLoreSource, loadSavedLoreText, loreTemplate, parseLore, saveLoreSource, saveLoreText,
  entryWeight, UNALIGNED_COLOR, type BundledLore, type LoreEntry, type LorePack, type LoreSource,
} from './lore';
import { Flight, Streaks, apparentPosition, relativityGlsl, relativityUniforms } from './flight';
import { buildTerritory, ownerColors, TerritoryShells, updateDiskSites, type Territory } from './territory';
import { applyStaticStrings, t } from './i18n';
import { OptionsPager } from './optionsPager';
import { Constellations } from './constellations';
import { BUILTIN_PRESETS, isViewSetting, loadUserPresets, resolvePreset, saveUserPresets, viewOf, type ViewSettings } from './presets';

const GLIDE_MS = 900;
/** Camera distance from the focus for "View from Earth" (the nearest star is ~1.3 pc away). */
const EARTH_VIEW_DIST = 0.02;
/** hiddenFactions key for lore systems with no faction (can't clash with a faction name). */
const UNALIGNED_KEY = '\u0000unaligned';
/** Apparent magnitude (from Sol) bright enough for a "bright star" label: the ~90 brightest stars. */
const SKY_LABEL_MAG = 2.6;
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
const HIDDEN_FACTIONS_KEY = 'starmap.hiddenFactions.v1';
const PRESET_KEY = 'starmap.preset.v1';
const keysModal = document.getElementById('keys-modal') as HTMLDialogElement;
const loadingEl = document.getElementById('loading') as HTMLDivElement;
const loreModal = document.getElementById('lore-modal') as HTMLDialogElement;
const factionModal = document.getElementById('faction-modal') as HTMLDialogElement;
/** Phones (portrait or landscape): compact panels, lore in a modal, full-screen options. */
const COMPACT_QUERY = '(max-width: 700px), (max-height: 500px)';
const isCompact = () => window.matchMedia(COMPACT_QUERY).matches;

/** Copy to the clipboard; falls back to a hidden textarea where the Clipboard API is blocked (e.g. some iframes). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* unsupported */ }
    area.remove();
    return ok;
  }
}

async function start(): Promise<void> {
  applyStaticStrings();
  let data: StarData;
  try {
    const bar = document.createElement('div');
    bar.className = 'bar';
    const label = document.createElement('span');
    label.textContent = t('app.loading');
    loadingEl.replaceChildren(label, bar);
    data = await loadStars((loaded, total) => {
      if (total) {
        const pct = Math.min(100, Math.round((loaded / total) * 100));
        label.textContent = t('app.loadingPercent', { pct });
        bar.style.setProperty('--p', `${pct}%`);
      } else {
        label.textContent = t('app.loadingBytes', { mb: (loaded / 1e6).toFixed(1) });
      }
    });
  } catch (err) {
    loadingEl.textContent = t('app.loadError', { error: (err as Error).message });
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
  private sky: SkyField | null = null; // naked-eye stars beyond the map, loaded after start-up
  private skySpecs: (LabelSpec & { mag: number })[] = []; // brightest background stars, by magnitude from Sol
  private brightSpecs: (LabelSpec & { star: number; mag: number })[] = []; // in-map stars bright from Earth
  private constellations: Constellations | null = null;
  private readonly planetRings: PlanetRings;
  private readonly radar = new Radar();
  private readonly markers = new Markers();
  private readonly labels = new LabelLayer(labelsEl);
  private readonly settings: Settings;
  private readonly fullDraw: number; // draw distance that shows every star from any focus
  private readonly gui: GUI;

  private focus = 0; // star index; Sol is always index 0
  private readonly center = new THREE.Vector3(); // animated focus position
  private glide: { from: THREE.Vector3; to: THREE.Vector3; t0: number; zoom?: [number, number] } | null = null;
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
  private loreBundled: BundledLore[] = [];
  private readonly loreChoice = { value: 'none' }; // dropdown key: 'none' | 'loaded' | 'bundled:<file>'
  private loreCtrl: Controller | null = null;
  private loreToken = 0;

  // Territory
  private territory: Territory | null = null;
  private owners: Float32Array | null = null;
  private readonly shells = new TerritoryShells();
  private readonly hiddenFactions = new Set<string>(); // by name, so they survive rebuilds
  private hiddenLoreSys = new Set<number>(); // systems claimed by hidden factions: no lore label or glow
  private legendCollapsed = isCompact(); // phones start with just the heading chip

  // Presets
  private readonly presetChoice = { value: 'builtin:default' };
  private readonly presetName = { value: '' };
  private presetCtrl: Controller | null = null;
  private resetRangeBase: () => void = () => {};

  // Fly-through
  private readonly streaks: Streaks;
  private flight: Flight | null = null;
  private flightSystems: number[] = [];
  private flightLegs: number[] = [];
  /** Route drawn in flight, through the same aberration as the stars (thin line, subdivided legs). */
  private readonly flightLine: THREE.Line;
  private flightLabelSpecs: (LabelSpec & { pos: THREE.Vector3 })[] = [];
  private flightWaypointSpecs: (LabelSpec & { pos: THREE.Vector3 })[] = [];
  private readonly flightLabelsAt = new THREE.Vector3(Infinity, 0, 0);
  private toastTimer = 0;
  private saveTimer = 0;
  private infoExpanded = false;
  private routeListOpen = !isCompact();
  private forcedRouteTo = -1; // system the user asked to route to while auto-plotting is off
  private flyWhenReady = false;

  private readonly hoverRing = this.makeRing('pick-ring hover');
  private readonly focusRing = this.makeRing('pick-ring focus');
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private width = 1;
  private height = 1;

  constructor(private readonly data: StarData) {
    this.fullDraw = fullDrawRadius(data.extent);
    this.settings = defaultSettings(this.fullDraw);
    // The last session's view, then the query string on top.
    if (loadSavedSettings(this.settings)) {
      try { this.presetChoice.value = localStorage.getItem(PRESET_KEY) || 'custom'; } catch { /* no storage */ }
    }
    try {
      for (const name of JSON.parse(localStorage.getItem(HIDDEN_FACTIONS_KEY) ?? '[]') as string[]) this.hiddenFactions.add(name);
    } catch { /* no storage or bad data */ }
    // Any setting can be preset from the query string, e.g. ?visibleRadius=100&radarRadius=20&disk=false
    const settings = this.settings as unknown as Record<string, unknown>;
    for (const [k, v] of new URLSearchParams(location.search)) {
      if (!(k in settings)) continue;
      const cur = settings[k];
      settings[k] = typeof cur === 'number' ? Number(v) || cur : typeof cur === 'boolean' ? v !== 'false' && v !== '0' : v;
      this.presetChoice.value = 'custom';
    }
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setClearColor(0x02040a);
    this.camera = new THREE.PerspectiveCamera(FOV, 1, 0.002, 5000);

    this.stars = new StarField(data);
    this.planetRings = new PlanetRings(data, this.stars);
    this.router = new Router(data);
    this.location = data.system[0];
    try {
      const saved = localStorage.getItem(LOCATION_KEY);
      const i = saved ? data.findStar(saved) : -1;
      if (i >= 0) this.location = data.system[i];
    } catch { /* no storage */ }
    this.buildFeatureSpecs();
    this.buildBrightSpecs();
    this.streaks = new Streaks(data);
    this.flightLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        uniforms: { ...relativityUniforms(), uColor: { value: new THREE.Color(ROUTE_COLOR) } },
        vertexShader: /* glsl */ `
          ${relativityGlsl}
          void main() {
            float D;
            gl_Position = projectionMatrix * viewMatrix * vec4(relApparent(position, D), 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          void main() { gl_FragColor = vec4(uColor, 0.75); }`,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.flightLine.frustumCulled = false;
    this.flightLine.renderOrder = 5;
    this.flightLine.visible = false;
    this.scene.add(this.flightLine);
    this.scene.add(this.radar.group, this.markers.group, this.stars.points, this.streaks.mesh, this.featureRings.group, this.shells.group, this.planetRings.points);
    void loadSky().then((sky) => {
      if (!sky) return;
      this.sky = new SkyField(sky);
      this.sky.uniforms.uPixelRatio.value = this.stars.uniforms.uPixelRatio.value;
      this.scene.add(this.sky.points);
      this.buildSkySpecs();
    });
    void Constellations.load().then((c) => {
      if (!c) return;
      this.constellations = c;
      this.scene.add(c.lines);
    });

    starPosition(data, 0, this.solPos);
    const solGeo = new THREE.BufferGeometry();
    solGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.solLine = new THREE.Line(solGeo, new THREE.LineBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.45, depthWrite: false }));
    this.solLine.frustumCulled = false;
    this.solLine.renderOrder = 3;
    this.scene.add(this.solLine);
    this.solSpec = { key: 'sol', world: this.solPos, text: t('labels.sol'), cls: 'star sol', fixed: true, centred: false };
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
    this.controls.minDistance = EARTH_VIEW_DIST; // close enough to look out from the focus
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
    new ResizeObserver(() => this.resize()).observe(canvas);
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
    let autoFly = false;
    // `#route=Sol>Wolf 359` sets a route and focuses its start.
    if (hash.startsWith('route=')) {
      const [a, b] = hash.slice(6).split('>').map(find);
      if (a === undefined || b === undefined || a < 0 || b < 0) return;
      // A route link puts you at A, looking at B.
      this.location = this.data.system[a];
      name = this.data.name(b).toLowerCase();
      // `?fly` autoplays the fly-through (shareable "watch the trip" links).
      autoFly = new URLSearchParams(location.search).has('fly');
    }
    const i = find(name);
    if (i < 0) return;
    this.focusOn(i);
    if (autoFly) this.flyWhenReady = true; // fly once the worker returns the route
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
    if (this.glide.zoom) {
      const [a, b] = this.glide.zoom;
      // Ease the camera distance geometrically, so a big zoom doesn't rush the last stretch.
      this.tmp2.subVectors(this.camera.position, this.center).setLength(a * Math.pow(b / a, e));
      this.camera.position.copy(this.center).add(this.tmp2);
    }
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
    if (tu.uTerritory.value) updateDiskSites(tu, this.territory, this.center, s.radarRadius, this.hiddenFactionIds());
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
    u.uHideFocus.value = s.hideFocus ? 1 : 0;
    u.uTerritoryTint.value = s.territoryTint && this.territory ? 1 : 0;
    this.markers.setView(camDist, s.nearFade);
    this.planetRings.points.visible = s.planetTags;
    this.planetRings.showFar = s.labelFilter === 'planets';
    this.updateSky();
    if (this.constellations) this.constellations.lines.visible = s.constellations;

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
      if (si === focusSys ? s.hideFocus : dist * dist > r2 || d.absmag[star] > s.magLimit || !this.passesLabelFilter(si)) return;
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
        text: f.name,
        sub: t(far ? 'labels.featureFar' : 'labels.feature', { kind: t(`featureKinds.${f.kind}`), dist: formatDistance(f.dist, s.units) }),
        cls: far ? 'feature far' : 'feature',
        fixed: true,
        centred: true,
        far,
      };
    });
  }

  /**
   * Star-label filter: with "habitable", only systems with an F–K main-sequence member are labelled;
   * with "planets", only systems with known exoplanets.
   */
  private passesLabelFilter(sys: number): boolean {
    switch (this.settings.labelFilter) {
      case 'habitable': return this.data.systems[sys].members.some((i) => isHabitableDwarf(this.data, i));
      case 'planets': return this.data.systemPlanets[sys] > 0;
      case 'none': return false;
      default: return true;
    }
  }

  /** Planet tag class for a star label ('' when the system has no known planets or tags are off). */
  private planetCls(sys: number): string {
    return this.settings.planetTags && this.data.systemPlanets[sys] > 0 ? ' planets' : '';
  }

  // ---------------------------------------------------------------- background sky

  private updateSky(): void {
    if (!this.sky) return;
    const s = this.settings;
    this.sky.points.visible = s.sky;
    const u = this.sky.uniforms;
    u.uUseColor.value = s.colour ? 1 : 0;
    u.uSizeScale.value = s.starSize;
  }

  /** Labels for the brightest named background stars (as seen from Sol). */
  private buildSkySpecs(): void {
    const sky = this.sky;
    if (!sky) return;
    const out: typeof this.skySpecs = [];
    for (const [i, name] of sky.data.names) {
      const mag = sky.apparentMag(i, this.solPos);
      if (mag <= SKY_LABEL_MAG) out.push({ key: `sky-${i}`, mag, world: sky.position(i), text: name, cls: 'star sky' });
    }
    this.skySpecs = out.sort((a, b) => a.mag - b.mag);
  }

  /** Labels for map stars that are among the brightest in Earth's sky (same cut-off as the background). */
  private buildBrightSpecs(): void {
    const d = this.data;
    const p = new THREE.Vector3();
    const out: typeof this.brightSpecs = [];
    for (let i = 1; i < d.nNamed; i++) {
      const dist = Math.max(0.01, starPosition(d, i, p).distanceTo(this.solPos));
      const mag = d.absmag[i] + 5 * Math.log10(dist / 10);
      if (mag <= SKY_LABEL_MAG) out.push({ key: `bright-${i}`, star: i, mag, world: p.clone(), text: d.name(i), cls: 'star sky' });
    }
    this.brightSpecs = out.sort((a, b) => a.mag - b.mag);
  }

  /** Display name for a system: the lore rename if any, else the catalogue name. */
  private sysName(sys: number): string {
    return this.lore?.entries.get(sys)?.name || this.data.systems[sys].name;
  }

  /**
   * Lore labels: the systems within loreLabelRadius of the focus, ranked by distance ÷ weight
   * (influence, doubled for capitals) and capped at maxLoreLabels. The focused system always gets one.
   * loreStars keeps every visible lore system (highlighting, picking, fly-through labels).
   */
  private buildLoreSpecs(): void {
    this.loreSpecs = [];
    this.loreStars.clear();
    const pack = this.lore;
    if (!pack) return;
    const s = this.settings;
    const d = this.data;
    const focusSys = d.system[this.focus];
    const focusPos = starPosition(d, this.focus, new THREE.Vector3());
    const p = new THREE.Vector3();
    const ranked: { e: LoreEntry; star: number; dist: number; score: number }[] = [];
    for (const e of pack.entries.values()) {
      if (this.hiddenLoreSys.has(e.system)) continue; // hidden in the legend
      const star = d.systems[e.system].primary;
      this.loreStars.add(star);
      const dist = starPosition(d, star, p).distanceTo(focusPos);
      if (e.system !== focusSys && dist > s.loreLabelRadius) continue;
      ranked.push({ e, star, dist, score: e.system === focusSys ? -1 : dist / entryWeight(e) });
    }
    ranked.sort((a, b) => a.score - b.score);
    const withFocus = ranked[0]?.score === -1 ? 1 : 0; // the focus doesn't use up the cap
    for (const { e, star, dist } of ranked.slice(0, s.maxLoreLabels + withFocus)) {
      const isFocus = e.system === focusSys;
      this.loreSpecs.push({
        key: `lore-${e.system}`,
        star,
        world: starPosition(d, star, new THREE.Vector3()),
        text: this.sysName(e.system),
        sub: isFocus || !s.labelDistances ? undefined : formatDistance(dist, s.units),
        cls: this.loreCls(e),
        color: entryColor(pack, e),
        fixed: isFocus, // the rest declutter, nearest / most influential first
        uncounted: true, // their own cap, separate from Max labels
        centred: false,
      });
    }
  }

  /** Label class for a lore system: hollow marker when it has no faction. */
  private loreCls(e: LoreEntry): string {
    return e.faction ? 'star lore' : 'star lore unaligned';
  }

  private updateLabels(camDist: number): void {
    const s = this.settings;
    for (const r of this.radarSpecs) r.world.copy(r.local).add(this.center);
    for (const spec of this.starSpecs) {
      spec.alpha = spec.star === this.focus ? 1 : nearAlpha(this.depthOf(spec.world), camDist, s.nearFade);
      spec.cls = (spec.star === this.focus ? 'star focus' : spec.star === this.hover || this.data.system[this.hover] === this.data.system[spec.star] ? 'star hovered' : 'star')
        + this.planetCls(this.data.system[spec.star]);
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
        if (onRoute.has(sys) || spec.world.distanceTo(this.center) > s.visibleRadius || (s.hideFocus && spec.star === this.focus)) continue;
        spec.alpha = spec.star === this.focus ? 1 : Math.max(0.35, nearAlpha(this.depthOf(spec.world), camDist, s.nearFade));
        loreSys.add(sys);
        loreSpecs.push(spec);
      }
    }
    const featureSpecs = this.featureSpecs.filter((f) => (f.far ? s.landmarks : s.features));
    // Compass points stay without the disk (orientation for the sky view); ring labels go with it.
    const radarSpecs = s.overlays ? this.radarSpecs.filter((r) => s.disk || r.cls === 'compass') : [];
    const focusKey = `route-${d.system[this.focus]}`;
    const routeSpecs = s.hideFocus ? this.routeSpecs.filter((r) => r.key !== focusKey) : this.routeSpecs;
    const specs: LabelSpec[] = [...radarSpecs, ...routeSpecs, ...loreSpecs, ...featureSpecs];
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
    const skySpecs: (LabelSpec & { mag: number })[] = [];
    if (s.overlays && s.skyLabels) {
      // Stars already labelled some other way keep that label.
      const shown = new Set([...onRoute, ...loreSys, ...starSpecs.map((x) => d.system[x.star])]);
      if (showSol) shown.add(solSys);
      for (const b of this.brightSpecs) if (!shown.has(d.system[b.star])) skySpecs.push(b);
      if (s.sky) skySpecs.push(...this.skySpecs);
      skySpecs.sort((a, b) => a.mag - b.mag);
    }
    const conSpecs = s.constellations && s.constellationNames && this.constellations ? this.constellations.specs : [];
    this.labels.update([...specs, ...starSpecs, ...skySpecs, ...conSpecs], this.camera, this.width, this.height, s.maxLabels);
    this.updateSolPointer(showSol);
    this.placeRing(this.focusRing, this.settings.hideFocus ? -1 : this.focus);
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
    (el.lastElementChild as HTMLElement).textContent = t('labels.solPointer', { dist: el.dataset.dist ?? '' });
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
      if (e.key === 'h' || e.key === 'H') {
        this.gui.show(this.gui._hidden);
        document.body.classList.toggle('options-open', !this.gui._hidden && !this.gui._closed);
      }
      if (e.key === 'o' || e.key === 'O') {
        this.settings.overlays = !this.settings.overlays;
        this.markersDirty = true;
        this.gui.controllersRecursive().forEach((c) => c.updateDisplay());
        this.saveView();
      }
      if (e.key === 'p' || e.key === 'P') this.cyclePreset(e.shiftKey ? -1 : 1);
      if (e.key === 'e' || e.key === 'E') this.viewFromEarth();
      if (e.key === '?') keysModal.open ? keysModal.close() : keysModal.showModal();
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
      for (const [star, h] of this.data.planets) {
        if (renamed.length < 4 && h.host.toLowerCase().includes(q) && h.host !== this.data.name(star)) renamed.push(star);
      }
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
        const host = this.data.planets.get(i)?.host;
        const other = alias ?? (host && host !== this.data.name(i) && host.toLowerCase().includes(q) ? host : undefined);
        name.textContent = other ? `${other} (${this.data.name(i)})` : this.data.name(i);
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
    const gui = new GUI({ title: t('options.title') });
    const markers = () => { this.markersDirty = true; };
    const labels = () => { this.candidatesDirty = true; };
    const radar = () => { this.radarDirty = true; this.markersDirty = true; };
    const maxR = Math.max(1, this.data.maxDist);
    const pages: { folder: GUI; name: string }[] = [];
    const page = (key: Parameters<typeof t>[0]) => {
      const name = t(key);
      const folder = gui.addFolder(name);
      pages.push({ folder, name });
      return folder;
    };

    const general = page('options.pages.general');
    this.presetCtrl = general.add(this.presetChoice, 'value', {}).name(t('options.general.preset'))
      .onChange((v: string) => this.applyPreset(v));
    general.add(this.presetName, 'value').name(t('options.general.presetName'));
    general.add({ save: () => this.savePreset() }, 'save').name(t('options.general.savePreset'));
    general.add({ del: () => this.deletePreset() }, 'del').name(t('options.general.deletePreset'));
    this.refreshPresetDropdown();
    general.add(s, 'overlays').name(t('options.general.overlays')).onChange(markers);
    general.add(s, 'showSol').name(t('options.general.showSol'));
    general.add(s, 'hideFocus').name(t('options.general.hideFocus')).onChange(() => { labels(); this.applyRoute(); });
    general.add({ sol: () => this.focusOn(0) }, 'sol').name(t('options.general.returnToSol'));
    general.add({ earth: () => this.viewFromEarth() }, 'earth').name(t('options.general.viewFromEarth'));
    general.add({ link: () => void this.copyViewLink() }, 'link').name(t('options.general.copyLink'));
    general.add({ keys: () => keysModal.showModal() }, 'keys').name(t('options.general.shortcuts'));
    general.add({ reset: () => this.resetAll() }, 'reset').name(t('options.general.reset'));
    // Phones have no room for the credits line on the map, so it lives here (CSS shows it only then).
    const credits = document.createElement('div');
    credits.className = 'options-credits';
    credits.innerHTML = t('app.creditsHtml');
    general.$children.appendChild(credits);

    const display = page('options.pages.display');
    display.add(s, 'colour').name(t('options.display.colour')).onChange(markers);
    display.add(s, 'luminosity').name(t('options.display.luminosity'));
    display.add(s, 'starSize', 0.2, 4, 0.05).name(t('options.display.starSize'));
    display.add(s, 'nearFade', 0, 1, 0.01).name(t('options.display.nearFade'));
    display.add(s, 'units', { [t('options.display.parsecs')]: 'pc', [t('options.display.lightYears')]: 'ly' }).name(t('options.display.units'))
      .onChange(() => { radar(); labels(); this.updateInfo(); this.buildFeatureSpecs(); this.applyRoute(); });
    display.add(s, 'labelDistances').name(t('options.display.labelDistances')).onChange(() => { labels(); this.applyRoute(); });
    display.add(s, 'labelFilter', {
      [t('options.display.labelAll')]: 'all',
      [t('options.display.labelHabitable')]: 'habitable',
      [t('options.display.labelPlanets')]: 'planets',
      [t('options.display.labelNone')]: 'none',
    }).name(t('options.display.labelFilter'))
      .onChange(() => { labels(); this.flightLabelsAt.set(Infinity, 0, 0); });
    display.add(s, 'features').name(t('options.display.features'));
    display.add(s, 'landmarks').name(t('options.display.landmarks'));
    display.add(s, 'planetTags').name(t('options.display.planetTags'));
    display.add(s, 'sky').name(t('options.display.sky'));
    display.add(s, 'skyLabels').name(t('options.display.skyLabels'));
    display.add(s, 'constellations').name(t('options.display.constellations'));
    display.add(s, 'constellationNames').name(t('options.display.constellationNames'));

    const range = page('options.pages.range');
    // "Scale all" multiplies each range's base value, so ratios survive and moving it back undoes it
    // even after clamping. Editing an individual slider updates its base.
    type RangeKey = 'visibleRadius' | 'radarRadius' | 'labelRadius';
    const limits: Record<RangeKey, [number, number]> = { visibleRadius: [1, this.fullDraw], radarRadius: [1, Math.min(50, maxR)], labelRadius: [1, Math.min(50, maxR)] };
    const base: Record<RangeKey, number> = { visibleRadius: s.visibleRadius, radarRadius: s.radarRadius, labelRadius: s.labelRadius };
    const master = { scale: 1 };
    const ctrls = {} as Record<RangeKey, Controller>;
    // After a preset: its ranges become the new base, at a scale of 1.
    this.resetRangeBase = () => {
      master.scale = 1;
      for (const k of Object.keys(base) as RangeKey[]) base[k] = s[k];
    };
    range.add(master, 'scale', 0.2, 5, 0.01).name(t('options.range.scale')).onChange(() => {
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
    rangeCtrl('visibleRadius', t('options.range.visible'));
    rangeCtrl('radarRadius', t('options.range.radar'), radar);
    rangeCtrl('labelRadius', t('options.range.labels'), labels);
    range.add(s, 'maxLabels', 0, 200, 1).name(t('options.range.maxLabels'));
    range.add(s, 'magLimit', -5, 20, 0.1).name(t('options.range.magLimit')).onChange(() => { markers(); labels(); });

    const r = page('options.pages.radar');
    r.add(s, 'disk').name(t('options.radar.disk'));
    r.add(s, 'compass', { [t('options.radar.names')]: 'names', [t('options.radar.degrees')]: 'degrees', [t('options.radar.off')]: 'off' }).name(t('options.radar.compass')).onChange(radar);
    r.add(s, 'rings').name(t('options.radar.rings')).onChange(radar);
    r.add(s, 'ringLabels').name(t('options.radar.ringLabels')).onChange(radar);
    r.add(s, 'stems').name(t('options.radar.stems')).onChange(markers);
    r.add(s, 'disks').name(t('options.radar.disks')).onChange(markers);
    r.add(s, 'diskSize', 0.2, 3, 0.05).name(t('options.radar.diskSize')).onChange(markers);
    r.add(s, 'radial', { [t('options.radar.off')]: 'off', [t('options.radar.alongPlane')]: 'plane', [t('options.radar.direct')]: 'direct' }).name(t('options.radar.radial')).onChange(markers);

    const rt = page('options.pages.routing');
    const reroute = () => this.computeRoute();
    rt.add(s, 'maxJump', 0.5, 10, 0.1).name(t('options.routing.maxJump')).onFinishChange(reroute);
    rt.add(s, 'clearance', 0, 2, 0.05).name(t('options.routing.clearance')).onFinishChange(reroute);
    rt.add(s, 'clearanceScale', { [t('options.routing.scaleMass')]: 'mass', [t('options.routing.scaleSqrt')]: 'sqrt', [t('options.routing.scaleNone')]: 'none' }).name(t('options.routing.clearanceScale')).onChange(reroute);
    rt.add(s, 'prefer', { [t('options.routing.shortest')]: 'distance', [t('options.routing.fewest')]: 'jumps' }).name(t('options.routing.prefer')).onChange(reroute);
    rt.add(s, 'autoRoute').name(t('options.routing.autoRoute')).onChange(reroute);
    rt.add({ move: () => this.setLocation(this.data.system[this.focus]) }, 'move').name(t('options.routing.jumpHere'));

    const fly = page('options.pages.fly');
    fly.add({ go: () => this.startFlight() }, 'go').name(t('options.fly.go'));
    fly.add(s, 'flyBeta', 0, 0.995, 0.005).name(t('options.fly.speed'));
    fly.add(s, 'flyLegSeconds', 1, 10, 0.5).name(t('options.fly.legSeconds'));
    fly.add(s, 'flyRouteLine').name(t('options.fly.routeLine'));
    fly.add(s, 'flyLabels').name(t('options.fly.labels'));
    fly.add(s, 'aberration').name(t('options.fly.aberration'));
    fly.add(s, 'doppler').name(t('options.fly.doppler'));
    fly.add(s, 'streaks').name(t('options.fly.streaks'));
    fly.add(s, 'streakLength', 0.1, 4, 0.05).name(t('options.fly.streakLength'));

    const lore = page('options.pages.lore');
    this.loreCtrl = lore.add(this.loreChoice, 'value', { [t('options.lore.none')]: 'none' }).name(t('options.lore.source'))
      .onChange((v: string) => void this.selectLore(this.sourceFromKey(v), true));
    lore.add(s, 'loreHighlights').name(t('options.lore.highlights'));
    lore.add(s, 'loreLabelRadius', 1, this.fullDraw, 1).name(t('options.lore.labelRadius')).onChange(labels);
    lore.add(s, 'maxLoreLabels', 0, 200, 1).name(t('options.lore.maxLabels')).onChange(labels);
    lore.add({ help: () => (document.getElementById('lore-help') as HTMLDialogElement).showModal() }, 'help').name(t('options.lore.help'));
    lore.add({ load: () => this.pickLoreFile() }, 'load').name(t('options.lore.load'));
    lore.add({ tpl: () => this.downloadTemplate() }, 'tpl').name(t('options.lore.template'));
    lore.add({ clear: () => this.clearAllLore() }, 'clear').name(t('options.lore.clear'));

    const terr = page('options.pages.territory');
    const reTerr = () => this.rebuildTerritory();
    const legend = () => { this.markersDirty = true; this.renderLegend(); };
    terr.add(s, 'territoryReach', 0.5, 15, 0.5).name(t('options.territory.reach')).onFinishChange(reTerr);
    terr.add(s, 'legend').name(t('options.territory.legend')).onChange(() => this.renderLegend());
    terr.add(s, 'territoryTint').name(t('options.territory.tint')).onChange(legend);
    terr.add(s, 'territoryDisk').name(t('options.territory.disk')).onChange(legend);
    terr.add(s, 'territoryShells').name(t('options.territory.shells')).onChange(legend);
    terr.add(s, 'shellOpacity', 0.05, 1, 0.05).name(t('options.territory.opacity'));

    // Editing any view setting by hand leaves the preset ("Custom" until saved).
    gui.onChange(({ object, property }) => {
      this.saveView();
      const isView = (object === s && isViewSetting(property)) || object === master;
      if (!isView || this.presetChoice.value === 'custom') return;
      this.presetChoice.value = 'custom';
      this.refreshPresetDropdown();
    });
    new OptionsPager(gui, pages);
    // On phones the open panel takes over the screen, leaving the map as a live preview.
    gui.onOpenClose((changed) => {
      if (changed === gui) document.body.classList.toggle('options-open', !gui._closed);
    });
    gui.close(); // start minimised
    return gui;
  }

  // ---------------------------------------------------------------- presets

  /** Dropdown keys: 'builtin:<id>' and 'user:<name>', in display order. */
  private presetKeys(): { key: string; label: string; values: ViewSettings }[] {
    const user = loadUserPresets();
    return [
      ...BUILTIN_PRESETS.map((p) => ({ key: `builtin:${p.id}`, label: t(`presets.builtin.${p.id}`), values: p.values })),
      ...Object.keys(user).sort((a, b) => a.localeCompare(b)).map((name) => ({ key: `user:${name}`, label: t('presets.user', { name }), values: user[name] })),
    ];
  }

  private refreshPresetDropdown(): void {
    const opts: Record<string, string> = {};
    const keys = this.presetKeys();
    for (const p of keys) opts[p.label] = p.key;
    // Once the view is edited by hand it no longer matches a preset.
    if (!keys.some((p) => p.key === this.presetChoice.value)) opts[t('presets.custom')] = this.presetChoice.value;
    this.presetCtrl?.options(opts).updateDisplay();
  }

  private applyPreset(key: string): void {
    const p = this.presetKeys().find((x) => x.key === key);
    if (!p) return;
    const s = this.settings;
    const oldRadar = s.radarRadius;
    const oldReach = s.territoryReach;
    Object.assign(s, resolvePreset(p.values, this.fullDraw));
    this.presetChoice.value = key;
    this.presetName.value = key.startsWith('user:') ? key.slice(5) : '';
    this.resetRangeBase();
    // Keep the radar framed, as "Scale all" does.
    this.camera.position.sub(this.controls.target).multiplyScalar(s.radarRadius / oldRadar).add(this.controls.target);
    this.radarDirty = this.markersDirty = this.candidatesDirty = true;
    this.flightLabelsAt.set(Infinity, 0, 0);
    this.buildFeatureSpecs();
    if (s.territoryReach !== oldReach) this.rebuildTerritory();
    else this.renderLegend();
    this.applyRoute();
    this.updateInfo();
    this.gui.controllersRecursive().forEach((c) => c.updateDisplay());
    this.refreshPresetDropdown();
    this.saveView();
    this.toast(t('presets.applied', { name: p.label }));
  }

  private cyclePreset(step: number): void {
    const keys = this.presetKeys();
    const k = keys.findIndex((p) => p.key === this.presetChoice.value);
    const next = keys[(((k < 0 ? (step > 0 ? -1 : 0) : k) + step) % keys.length + keys.length) % keys.length];
    this.applyPreset(next.key);
  }

  private savePreset(): void {
    const name = this.presetName.value.trim();
    if (!name) { this.toast(t('presets.needName')); return; }
    const user = loadUserPresets();
    user[name] = viewOf(this.settings);
    saveUserPresets(user);
    this.presetChoice.value = `user:${name}`;
    this.refreshPresetDropdown();
    this.toast(t('presets.saved', { name }));
  }

  private deletePreset(): void {
    const key = this.presetChoice.value;
    if (!key.startsWith('user:')) { this.toast(t('presets.cantDelete')); return; }
    const name = key.slice(5);
    const user = loadUserPresets();
    delete user[name];
    saveUserPresets(user);
    this.presetChoice.value = 'custom';
    this.presetName.value = '';
    this.refreshPresetDropdown();
    this.toast(t('presets.deleted', { name }));
  }

  // ---------------------------------------------------------------- saving, sharing, sky view

  /** Remember the options, preset choice and hidden factions for the next visit (debounced). */
  private saveView(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      saveSettings(this.settings);
      try {
        localStorage.setItem(PRESET_KEY, this.presetChoice.value);
        localStorage.setItem(HIDDEN_FACTIONS_KEY, JSON.stringify([...this.hiddenFactions]));
      } catch { /* no storage */ }
    }, 300);
  }

  /** Back to a fresh start: default options (routing included) and every faction shown. */
  private resetAll(): void {
    const s = this.settings;
    const d = defaultSettings(this.fullDraw);
    s.autoRoute = d.autoRoute; s.maxJump = d.maxJump; s.clearance = d.clearance; s.clearanceScale = d.clearanceScale; s.prefer = d.prefer;
    this.hiddenFactions.clear();
    this.applyFactionVisibility();
    this.applyPreset('builtin:default');
    this.computeRoute();
    this.toast(t('toast.reset'));
  }

  /** The night sky from Earth: the sky preset, then glide to Sol and zoom right in to look out from it. */
  private viewFromEarth(): void {
    if (this.flight) return;
    this.applyPreset('builtin:earthSky');
    this.focusOn(0);
    const dist = this.camera.position.distanceTo(this.controls.target);
    if (this.glide) this.glide.zoom = [dist, EARTH_VIEW_DIST];
  }

  /**
   * A link that reopens this view: options that differ from the defaults as query parameters, and the
   * focus (or, away from your location, `#route=Location>Focus`) in the hash.
   */
  private viewLink(): string {
    const d = this.data;
    const defaults = defaultSettings(this.fullDraw) as unknown as Record<string, unknown>;
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(this.settings)) if (v !== defaults[k]) params.set(k, String(v));
    const name = (sys: number) => d.name(d.systems[sys].primary);
    const focusSys = d.system[this.focus];
    const hash = this.location === focusSys ? d.name(this.focus) : `route=${name(this.location)}>${d.name(this.focus)}`;
    const query = params.toString();
    return `${location.origin}${location.pathname}${query ? `?${query}` : ''}#${encodeURIComponent(hash)}`;
  }

  private async copyViewLink(): Promise<void> {
    const link = this.viewLink();
    this.toast(t(await copyText(link) ? 'toast.linkCopied' : 'toast.copyFailed'));
  }

  /** Plain-text route for pasting into notes or chat. */
  private routeText(): string | null {
    const o = this.routeOutcome;
    if (!o?.ok) return null;
    const { units } = this.settings;
    const r = o.route;
    const lines = [t('route.copyHeader', {
      from: this.sysName(r.systems[0]),
      to: this.sysName(r.systems[r.systems.length - 1]),
      jumps: t('route.jumps', { n: r.legs.length }),
      total: formatDistance(r.total, units),
    })];
    r.systems.forEach((sys, k) => {
      lines.push(k === 0 ? `${k + 1}. ${this.sysName(sys)}` : t('route.copyLine', { n: k + 1, name: this.sysName(sys), dist: formatDistance(r.legs[k - 1], units) }));
    });
    return lines.join('\n');
  }

  private async copyRoute(): Promise<void> {
    const text = this.routeText();
    if (text) this.toast(t(await copyText(text) ? 'toast.routeCopied' : 'toast.copyFailed'));
  }

  /** Known exoplanets of a system, grouped by host star, inner to outer. */
  private planetList(sysIdx: number): HTMLElement {
    const d = this.data;
    const units = (v: number | null, unit: string, digits = 3) => (v === null ? null : `${Number(v.toPrecision(digits))} ${unit}`);
    const describe = (p: Planet) => [
      p.mass === null ? null : t(p.massIsMin ? 'info.planetMassMin' : 'info.planetMass', { mass: units(p.mass, 'M⊕')! }),
      units(p.radius, 'R⊕'),
      p.period === null ? null : p.period < 1000 ? units(p.period, t('info.days')) : units(p.period / 365.25, t('info.years')),
      units(p.a, 'AU'),
      units(p.eqTemp, 'K'),
    ].filter(Boolean).join(' · ');
    const box = document.createElement('div');
    box.className = 'planets';
    const hosts = d.systems[sysIdx].members.filter((m) => d.planets.has(m));
    for (const m of hosts) {
      const h = d.planets.get(m)!;
      const head = document.createElement('div');
      head.className = 'planet-host';
      head.textContent = t('info.planetsOf', { host: h.host });
      box.appendChild(head);
      const ul = document.createElement('ul');
      for (const p of h.planets) {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.className = 'planet-name';
        name.textContent = p.letter;
        li.title = t('info.planetDiscovery', { method: p.method, year: p.year ?? '?' });
        li.append(name, document.createTextNode(describe(p) || '—'));
        ul.appendChild(li);
      }
      box.appendChild(ul);
    }
    return box;
  }

  private updateInfo(): void {
    const d = this.data;
    const i = this.focus;
    const s = this.settings;
    const sysIdx = d.system[i];
    const sys = d.systems[sysIdx];
    const fromSol = starPosition(d, i, this.tmp).distanceTo(starPosition(d, 0, this.tmp2));
    const L = luminosity(d.absmag[i]);
    const entry = this.lore?.entries.get(sysIdx);
    const here = this.location === sysIdx;
    const rows: [string, string][] = [];
    const summary: string[] = [];
    if (entry?.name) rows.push([t('info.catalogueName'), d.name(i)]);
    if (sys.members.length > 1) rows.push([t('info.system'), t('info.systemValue', { name: this.sysName(sysIdx), n: sys.members.length })]);
    const type = d.spect(i) || (d.kind[i] === 1 ? t('info.whiteDwarf') : d.kind[i] === 2 ? t('info.brownDwarf') : '');
    if (type) {
      rows.push([d.spect(i) ? t('info.spectralType') : t('info.type'), type]);
      summary.push(type);
    }
    rows.push([t('info.absMag'), d.absmag[i].toFixed(2)]);
    rows.push([t('info.luminosity'), `${L < 0.01 ? L.toExponential(1) : L.toPrecision(3)} L☉`]);
    if (i !== 0) {
      rows.push([t('info.fromSol'), formatDistance(fromSol, s.units)]);
      summary.push(t('info.summaryFromSol', { dist: formatDistance(fromSol, s.units) }));
    }
    if (here) {
      rows.push([t('info.location'), t('info.youAreHere')]);
      summary.push(t('info.youAreHere'));
    }
    const nPlanets = d.systemPlanets[sysIdx];
    if (nPlanets) {
      rows.push([t('info.planets'), String(nPlanets)]);
      summary.push(t('info.summaryPlanets', { n: nPlanets }));
    }
    const owner = this.territory?.ownerOfStar[i] ?? -1;
    if (owner >= 0) {
      const claimed = this.territory!.sites.some((x) => x.system === sysIdx);
      const name = this.territory!.factions[owner].name;
      rows.push([t('info.faction'), claimed ? name : t('info.factionTerritory', { name })]);
    }

    const el = (tag: string, cls = '', text = '') => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text) e.textContent = text;
      return e;
    };
    infoEl.replaceChildren();
    infoEl.classList.toggle('expanded', this.infoExpanded);
    const head = el('div', 'info-head');
    head.appendChild(el('h2', '', entry?.name || d.name(i)));
    // Phones show a one-line summary; the full table is behind this toggle.
    const toggle = el('button', 'toggle', this.infoExpanded ? '▴' : '▾') as HTMLButtonElement;
    toggle.setAttribute('aria-expanded', String(this.infoExpanded));
    toggle.setAttribute('aria-label', t(this.infoExpanded ? 'info.hideDetails' : 'info.showDetails'));
    toggle.addEventListener('click', () => { this.infoExpanded = !this.infoExpanded; this.updateInfo(); });
    head.appendChild(toggle);
    infoEl.appendChild(head);
    infoEl.appendChild(el('p', 'summary', summary.join(' · ')));
    const dl = el('dl', 'facts');
    for (const [k, v] of rows) dl.append(el('dt', '', k), el('dd', '', v));
    infoEl.appendChild(dl);
    if (nPlanets) infoEl.appendChild(this.planetList(sysIdx));

    const buttons = el('div', 'buttons');
    const button = (text: string, title: string, onClick: () => void, cls = '') => {
      const b = el('button', cls, text) as HTMLButtonElement;
      b.title = title;
      b.addEventListener('click', onClick);
      buttons.appendChild(b);
    };
    if (!here) {
      button(t('info.jumpTo'), t('info.jumpToTitle'), () => this.setLocation(sysIdx));
      button(t('info.routeTo'), t('info.routeToTitle'), () => this.routeToFocus());
      button(t('info.flyTo'), t('info.flyToTitle'), () => this.flyToFocus(), 'primary');
    }
    if (entry) button(t('info.lore'), t('info.loreTitle'), () => this.openLoreModal(), 'lore-btn');
    if (i !== 0) button(t('info.sol'), t('info.solTitle'), () => this.focusOn(0));
    infoEl.appendChild(buttons);
    this.renderLorePanel();
  }

  /** Lore for the focused system into `target`; false if it has none. */
  private renderLoreContent(target: HTMLElement): boolean {
    const pack = this.lore;
    const entry = pack?.entries.get(this.data.system[this.focus]);
    target.replaceChildren();
    if (!pack || !entry) return false;
    if (pack.title) {
      const src = document.createElement('div');
      src.className = 'source';
      src.textContent = pack.title;
      target.appendChild(src);
    }
    const heading = document.createElement('h2');
    heading.className = 'lore-name';
    heading.textContent = this.sysName(entry.system);
    target.appendChild(heading);
    if (entry.tags.length) {
      const tags = document.createElement('div');
      tags.className = 'tags';
      for (const tag of entry.tags) {
        const chip = document.createElement('span');
        chip.className = 'tag';
        chip.textContent = tag;
        chip.style.setProperty('--c', pack.tagColors.get(tag) ?? '');
        tags.appendChild(chip);
      }
      target.appendChild(tags);
    }
    const body = document.createElement('div');
    body.className = 'body';
    body.innerHTML = entry.html; // sanitised by DOMPurify in parseLore
    target.appendChild(body);
    return true;
  }

  /** Desktop: lore sits under the info panel. Phones: it opens in a modal from the Lore button. */
  private renderLorePanel(): void {
    loreEl.hidden = !this.renderLoreContent(loreEl);
    if (loreModal.open && !this.renderLoreContent(loreModal.querySelector('.lore-content')!)) loreModal.close();
  }

  private openLoreModal(): void {
    if (this.renderLoreContent(loreModal.querySelector('.lore-content')!)) loreModal.showModal();
  }

  // ---------------------------------------------------------------- lore

  private async initLore(): Promise<void> {
    this.loreBundled = await fetchLoreManifest();
    // First visit: the user's loaded file if there is one (older saves), else the first bundled file.
    const src = loadLoreSource() ?? (loadSavedLoreText() ? { kind: 'loaded' } : this.loreBundled[0] ? { kind: 'bundled', file: this.loreBundled[0].file } : { kind: 'none' });
    await this.selectLore(src, false);
  }

  private sourceKey(src: LoreSource): string {
    return src.kind === 'bundled' ? `bundled:${src.file}` : src.kind;
  }

  private sourceFromKey(key: string): LoreSource {
    return key.startsWith('bundled:') ? { kind: 'bundled', file: key.slice(8) } : key === 'loaded' ? { kind: 'loaded' } : { kind: 'none' };
  }

  /** Switch the active lore (and remember the choice). Falls back to none if the source is missing. */
  private async selectLore(src: LoreSource, announce: boolean): Promise<void> {
    const token = ++this.loreToken;
    let text: string | null = null;
    let name = '';
    if (src.kind === 'loaded') {
      const saved = loadSavedLoreText();
      if (saved) ({ text, source: name } = saved);
    } else if (src.kind === 'bundled') {
      const file = src.file;
      text = await fetchBundledLore(file);
      name = this.loreBundled.find((b) => b.file === file)?.title ?? file;
    }
    if (token !== this.loreToken) return; // a newer choice won
    if (text === null) src = { kind: 'none' };
    saveLoreSource(src);
    this.applyLore(text, name, announce);
    this.refreshLoreDropdown(src);
  }

  private refreshLoreDropdown(src: LoreSource): void {
    const opts: Record<string, string> = { [t('options.lore.none')]: 'none' };
    for (const b of this.loreBundled) opts[b.title] = `bundled:${b.file}`;
    const saved = loadSavedLoreText();
    if (saved) opts[t('options.lore.loadedFile', { name: saved.source })] = 'loaded';
    this.loreChoice.value = this.sourceKey(src);
    this.loreCtrl?.options(opts).updateDisplay();
  }

  private applyLore(text: string | null, source: string, announce: boolean): void {
    const d = this.data;
    this.lore = text ? parseLore(text, d, source) : null;
    this.rebuildTerritory(); // also sets the lore highlights
    this.candidatesDirty = true;
    this.computeRoute();
    this.updateInfo();
    if (announce && this.lore) {
      const miss = this.lore.unmatched;
      const loaded = t('toast.loreLoaded', { title: this.lore.title ?? source, n: this.lore.entries.size });
      this.toast(miss.length ? t('toast.loreNotFound', { message: loaded, names: miss.slice(0, 5).join(', ') + (miss.length > 5 ? '…' : '') }) : loaded);
    }
  }

  private loadLoreFile(file: File): void {
    void file.text().then((text) => {
      saveLoreText(text, file.name);
      void this.selectLore({ kind: 'loaded' }, true);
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

  /** Clear every lore source, bundled included, and forget the loaded file. Stays cleared after reloads. */
  private clearAllLore(): void {
    saveLoreText(null);
    void this.selectLore({ kind: 'none' }, false);
    this.toast(t('toast.loreCleared'));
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
    this.territory = buildTerritory(this.data, this.lore, this.settings.territoryReach);
    this.applyFactionVisibility();
  }

  /** Indices of the factions hidden from the legend. */
  private hiddenFactionIds(): Set<number> {
    const ids = new Set<number>();
    this.territory?.factions.forEach((f, k) => { if (this.hiddenFactions.has(f.name)) ids.add(k); });
    return ids;
  }

  /**
   * Redraw for the visible factions: tints, shells, and the lore labels and highlights of their systems.
   * Hidden factions keep their space (so neighbours don't spill into it) but draw nothing.
   */
  private applyFactionVisibility(): void {
    const hidden = this.hiddenFactionIds();
    this.hiddenLoreSys = new Set(this.legendGroups().filter((g) => this.hiddenFactions.has(g.key)).flatMap((g) => g.systems));
    const d = this.data;
    const lit: number[] = [];
    if (this.lore) for (const sys of this.lore.entries.keys()) if (!this.hiddenLoreSys.has(sys)) lit.push(...d.systems[sys].members);
    this.stars.setHighlighted(lit);
    this.candidatesDirty = true; // rebuilds the lore labels
    this.flightLabelsAt.set(Infinity, 0, 0);
    this.owners = this.territory ? ownerColors(this.data, this.territory, hidden) : null;
    this.stars.setOwners(this.owners ?? new Float32Array(this.data.count * 4));
    this.shells.build(this.territory, hidden);
    this.markersDirty = true;
    this.renderLegend();
  }

  /**
   * Legend rows: each faction with lore systems, in the order the lore declares them, then the
   * systems with no faction. `key` is what hiddenFactions stores (faction name, or UNALIGNED_KEY).
   */
  private legendGroups(): { key: string; name: string; color: string; systems: number[] }[] {
    const pack = this.lore;
    if (!pack) return [];
    const groups = new Map<string, { key: string; name: string; color: string; systems: number[] }>();
    for (const [k, f] of pack.factions) groups.set(k, { key: f.name, name: f.name, color: f.color, systems: [] });
    const unaligned = { key: UNALIGNED_KEY, name: t('legend.unaligned'), color: UNALIGNED_COLOR, systems: [] as number[] };
    for (const e of pack.entries.values()) (e.faction ? groups.get(e.faction)! : unaligned).systems.push(e.system);
    return [...groups.values(), unaligned].filter((g) => g.systems.length);
  }

  /**
   * Faction legend: the heading folds it away; each faction's swatch shows/hides it on the map (its
   * territory and its systems' lore labels) and its name opens an alphabetical index of its systems.
   * Systems with no faction get an "Unaligned" row that works the same way.
   */
  private renderLegend(): void {
    const s = this.settings;
    const groups = this.legendGroups();
    legendEl.replaceChildren();
    legendEl.hidden = !s.legend || !groups.length;
    if (legendEl.hidden) return;
    legendEl.classList.toggle('collapsed', this.legendCollapsed);
    const head = document.createElement('button');
    head.className = 'legend-head';
    head.textContent = `${t('legend.heading')} ${this.legendCollapsed ? '▸' : '▾'}`;
    head.setAttribute('aria-expanded', String(!this.legendCollapsed));
    head.title = t(this.legendCollapsed ? 'legend.expand' : 'legend.collapse');
    head.addEventListener('click', () => { this.legendCollapsed = !this.legendCollapsed; this.renderLegend(); });
    legendEl.appendChild(head);
    if (this.legendCollapsed) return;

    // Rows scroll under a fixed heading when there are many factions (or little screen).
    const rows = document.createElement('div');
    rows.className = 'legend-rows';
    legendEl.appendChild(rows);
    for (const g of groups) {
      const hidden = this.hiddenFactions.has(g.key);
      const row = document.createElement('div');
      row.className = 'faction' + (hidden ? ' off' : '') + (g.key === UNALIGNED_KEY ? ' unaligned' : '');
      row.style.setProperty('--c', g.color);

      const swatch = document.createElement('button');
      swatch.className = 'swatch';
      swatch.setAttribute('role', 'switch');
      swatch.setAttribute('aria-checked', String(!hidden));
      swatch.setAttribute('aria-label', t('legend.toggleFaction', { name: g.name }));
      swatch.title = swatch.getAttribute('aria-label')!;
      swatch.addEventListener('click', () => {
        if (hidden) this.hiddenFactions.delete(g.key);
        else this.hiddenFactions.add(g.key);
        this.saveView();
        this.applyFactionVisibility();
      });

      const name = document.createElement('button');
      name.className = 'name';
      name.textContent = g.name;
      name.title = t('legend.listSystems', { name: g.name });
      name.addEventListener('click', () => {
        // On phones the open list covers the map, so fold it away behind the modal.
        if (isCompact()) { this.legendCollapsed = true; this.renderLegend(); }
        this.openFactionModal(g);
      });

      const n = document.createElement('span');
      n.className = 'sub';
      n.textContent = t('legend.systems', { n: g.systems.length });
      row.append(swatch, name, n);
      rows.appendChild(row);
    }
  }

  /**
   * Alphabetical index of a faction's systems in a large modal: grouped by first letter, filterable,
   * each with its distance from the current location. Picking one focuses it and closes the modal.
   */
  private openFactionModal(f: { name: string; color: string; systems: number[] }): void {
    const d = this.data;
    const color = f.color;
    const here = starPosition(d, d.systems[this.location].primary, new THREE.Vector3());
    const p = new THREE.Vector3();
    const focusSys = d.system[this.focus];
    const items = f.systems
      .map((sys) => ({
        sys,
        label: this.sysName(sys),
        dist: starPosition(d, d.systems[sys].primary, p).distanceTo(here),
      }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));

    factionModal.style.setProperty('--c', color);
    const title = factionModal.querySelector('h2')!;
    title.textContent = f.name;
    factionModal.querySelector('.count')!.textContent = t('legend.systems', { n: items.length });
    const filter = factionModal.querySelector('input')!;
    filter.value = '';
    const list = factionModal.querySelector('.faction-index') as HTMLDivElement;

    const render = () => {
      const q = filter.value.trim().toLocaleLowerCase();
      list.replaceChildren();
      let letter = '';
      let current: HTMLButtonElement | null = null;
      let shown = 0;
      for (const it of items) {
        if (q && !it.label.toLocaleLowerCase().includes(q)) continue;
        shown++;
        // Letter headings (anything not A–Z, e.g. digits or Greek, goes under '#').
        const first = it.label.charAt(0).toLocaleUpperCase();
        const head = /[A-Z]/.test(first) ? first : '#';
        if (head !== letter) {
          letter = head;
          const h = document.createElement('h3');
          h.textContent = head;
          list.appendChild(h);
        }
        const b = document.createElement('button');
        const name = document.createElement('span');
        name.textContent = it.label;
        const sub = document.createElement('span');
        sub.className = 'sub';
        sub.textContent = it.sys === this.location ? t('labels.youAreHere') : formatDistance(it.dist, this.settings.units);
        b.append(name, sub);
        if (it.sys === focusSys) { b.classList.add('current'); current = b; }
        b.addEventListener('click', () => {
          factionModal.close();
          this.focusOn(d.systems[it.sys].primary);
        });
        list.appendChild(b);
      }
      if (!shown) {
        const none = document.createElement('p');
        none.className = 'hint';
        none.textContent = t('legend.noMatch');
        list.appendChild(none);
      }
      return current;
    };
    filter.oninput = () => { render(); list.scrollTop = 0; };
    filter.onkeydown = (e) => {
      if (e.key === 'Enter') (list.querySelector('button') as HTMLButtonElement | null)?.click();
    };
    const current = render();
    factionModal.showModal();
    list.scrollTop = 0;
    current?.scrollIntoView({ block: 'center' });
    if (!isCompact()) filter.focus(); // don't pop the keyboard up on phones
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
      this.toast(t('flight.needRoute'));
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
    this.featureRings.group.visible = false; // cluster outlines get repetitive on long routes
    if (this.routeLine) this.routeLine.visible = false;
    this.buildFlightRoute(points);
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
    for (const u of this.relUniforms()) u.uRel.value = 0;
    this.streaks.mesh.visible = false;
    this.flightLine.visible = false;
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
    for (const u of this.relUniforms()) {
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
    // Capped at the map radius in flight, around the ship: the edge of that sphere is the white wall ahead.
    const flyVis = Math.min(s.visibleRadius, this.data.maxDist);
    u.uVisRadius.value = flyVis;
    u.uRadarRadius.value = flyVis; // no radar dimming in flight
    u.uMagLimit.value = s.magLimit;
    u.uUseColor.value = s.colour ? 1 : 0;
    u.uUseLum.value = s.luminosity ? 1 : 0;
    u.uSizeScale.value = s.starSize;
    this.planetRings.points.visible = false;
    if (this.constellations) this.constellations.lines.visible = false; // not aberrated, so they'd drift off the stars
    this.updateSky();
    const su = this.streaks.material.uniforms;
    su.uStreak.value = s.streakLength * 2.5 * pose.speed * pose.speed * Math.max(0.3, s.flyBeta);
    su.uRange.value = Math.min(s.visibleRadius, 30);
    this.streaks.mesh.visible = s.streaks && pose.speed > 0.02;

    this.flightLine.visible = s.flyRouteLine;
    this.renderer.render(this.scene, this.camera);
    this.updateFlightLabels(pose.position, pose.direction, s.aberration ? beta : 0);
    this.updateHud(pose.leg, beta);
    if (pose.done) this.endFlight(true);
  }

  private relUniforms() {
    const list = [this.stars.uniforms, this.streaks.material.uniforms, (this.flightLine.material as THREE.ShaderMaterial).uniforms];
    if (this.sky) list.push(this.sky.uniforms);
    return list;
  }

  /** Flight route line (legs subdivided so aberration can bend them) and waypoint labels. */
  private buildFlightRoute(points: THREE.Vector3[]): void {
    const SUB = 24;
    const pts: number[] = [];
    const p = new THREE.Vector3();
    for (let k = 0; k + 1 < points.length; k++) {
      for (let j = k === 0 ? 0 : 1; j <= SUB; j++) {
        p.lerpVectors(points[k], points[k + 1], j / SUB);
        pts.push(p.x, p.y, p.z);
      }
    }
    this.flightLine.geometry.dispose();
    this.flightLine.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.flightWaypointSpecs = this.flightSystems.map((sys, k) => ({
      key: `fly-route-${sys}`,
      pos: points[k],
      world: new THREE.Vector3(),
      text: this.sysName(sys),
      sub: k === 0 ? undefined : t('labels.waypoint', { n: k }),
      cls: 'star route',
      fixed: true,
      centred: false,
    }));
    this.flightLabelsAt.set(Infinity, 0, 0);
  }

  /** Label named and lore systems around the ship, at their aberrated (as drawn) positions. */
  private updateFlightLabels(ship: THREE.Vector3, dir: THREE.Vector3, beta: number): void {
    const s = this.settings;
    const d = this.data;
    const R = Math.max(2, s.labelRadius);
    if (s.flyLabels && ship.distanceToSquared(this.flightLabelsAt) > (R * 0.15) ** 2) {
      // Re-pick candidates only every so often: brightest (as seen from the ship) named primaries in range.
      this.flightLabelsAt.copy(ship);
      const p = new THREE.Vector3();
      const items: { spec: LabelSpec & { pos: THREE.Vector3 }; mag: number }[] = [];
      const route = new Set(this.flightSystems);
      const consider = (star: number) => {
        const sys = d.system[star];
        if (route.has(sys) || d.systems[sys].primary !== star || d.absmag[star] > s.magLimit || !this.passesLabelFilter(sys)) return;
        const dist = starPosition(d, star, p).distanceTo(ship);
        if (dist > R * 1.2) return;
        items.push({
          mag: d.absmag[star] + 5 * Math.log10(Math.max(dist, 0.01) / 10),
          spec: { key: `fly-${sys}`, pos: p.clone(), world: new THREE.Vector3(), text: this.sysName(sys), cls: (this.loreStars.has(star) ? this.loreCls(this.lore!.entries.get(sys)!) : 'star') + this.planetCls(sys), color: this.lore ? this.loreColor(sys) : undefined },
        });
      };
      for (let i = 0; i < d.nNamed; i++) consider(i);
      for (const star of this.loreStars) if (star >= d.nNamed) consider(star);
      items.sort((a, b) => a.mag - b.mag);
      this.flightLabelSpecs = items.slice(0, s.maxLabels * 2).map((x) => x.spec);
    }
    const specs: LabelSpec[] = [];
    const place = (spec: LabelSpec & { pos: THREE.Vector3 }) => apparentPosition(spec.pos, ship, dir, beta, spec.world);
    if (s.flyRouteLine) for (const w of this.flightWaypointSpecs) { place(w); specs.push(w); }
    if (s.flyLabels) {
      for (const spec of this.flightLabelSpecs) {
        const dist = spec.pos.distanceTo(ship);
        spec.alpha = 1 - THREE.MathUtils.smoothstep(dist, R * 0.75, R * 1.2);
        spec.sub = s.labelDistances ? formatDistance(dist, s.units) : undefined;
        place(spec);
        specs.push(spec);
      }
    }
    this.labels.update(specs, this.camera, this.width, this.height, s.maxLabels);
  }

  private loreColor(sys: number): string | undefined {
    const e = this.lore?.entries.get(sys);
    return e && this.lore ? entryColor(this.lore, e) : undefined;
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
      stop.textContent = t('flight.stop');
      stop.addEventListener('click', () => this.endFlight(false));
      hudEl.appendChild(stop);
    }
    const [legEl, speedEl, timeEl] = Array.from(hudEl.children) as HTMLElement[];
    const set = (el: HTMLElement, text: string) => { if (el.textContent !== text) el.textContent = text; };
    set(legEl, t('flight.leg', { n: leg + 1, total: legs.length, from, to, dist: formatDistance(legs[leg], s.units) }));
    set(speedEl, t('flight.speed', { beta: beta.toFixed(3), gamma: gamma(beta).toFixed(2) }));
    set(timeEl, t('flight.time', {
      cruise: cruise.toFixed(3),
      leg: legYears.toFixed(1),
      legShip: (legYears / gamma(cruise)).toFixed(1),
      total: totalYears.toFixed(1),
      totalShip: (totalYears / gamma(cruise)).toFixed(1),
    }));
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
    if (!(this.settings.autoRoute || this.forcedRouteTo === to) || from === to) {
      this.routeOutcome = null;
      this.routePending = false;
      this.flyWhenReady = false;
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
      if (this.flyWhenReady) {
        this.flyWhenReady = false;
        if (outcome.ok) this.startFlight();
      }
    });
  }

  /** Whether the current route runs from the current location to the focus. */
  private routeReady(): boolean {
    const o = this.routeOutcome;
    if (this.routePending || !o?.ok) return false;
    const sys = o.route.systems;
    return sys[0] === this.location && sys[sys.length - 1] === this.data.system[this.focus];
  }

  /** "Route to": plot (even with auto-plotting off) and show the waypoint list. */
  private routeToFocus(): void {
    this.routeListOpen = true;
    if (this.routeReady()) { this.renderRoutePanel(); return; }
    this.forcedRouteTo = this.data.system[this.focus];
    this.computeRoute();
  }

  /** "Fly to": fly the route to the focus, plotting it first if needed. */
  private flyToFocus(): void {
    if (this.routeReady()) { this.startFlight(); return; }
    this.forcedRouteTo = this.data.system[this.focus];
    this.flyWhenReady = true;
    this.computeRoute();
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
      const leg = route && k > 0
        ? s.labelDistances ? t('labels.waypointDist', { n: k, dist: formatDistance(route.legs[k - 1], s.units) }) : t('labels.waypoint', { n: k })
        : '';
      this.routeSpecs.push({
        key: `route-${sys}`,
        world: pos,
        text: this.sysName(sys),
        sub: k === 0 ? t('labels.youAreHere') : leg,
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
    h.textContent = t('route.heading');
    routeEl.appendChild(h);
    const line = (text: string, cls = '', parent: HTMLElement = routeEl) => {
      const p = document.createElement('p');
      p.className = cls;
      p.textContent = text;
      parent.appendChild(p);
    };
    const here = this.sysName(this.location);
    const target = d.system[this.focus];
    if (target === this.location) {
      line(t('route.youAreAt', { here }), 'ends');
      line(t('route.idleHint'), 'hint');
      return;
    }
    line(t('route.fromTo', { from: here, to: this.sysName(target) }), 'ends');
    if (!s.autoRoute && this.forcedRouteTo !== target) { line(t('route.off'), 'hint'); return; }
    if (this.routePending) { line(t('route.plotting'), 'hint'); return; }
    const o = this.routeOutcome;
    if (!o) return;
    if (!o.ok) {
      line(t(`route.errors.${o.error}`, { maxJump: formatDistance(s.maxJump, s.units), detail: o.detail ?? '' }), 'error');
      return;
    }
    const r = o.route;
    // The waypoint list folds away (closed by default on phones); the summary stays visible.
    const details = document.createElement('details');
    details.open = this.routeListOpen;
    details.addEventListener('toggle', () => { this.routeListOpen = details.open; });
    const summary = document.createElement('summary');
    summary.className = 'summary';
    summary.textContent = t('route.summary', {
      jumps: t('route.jumps', { n: r.legs.length }),
      total: formatDistance(r.total, s.units),
      longest: formatDistance(Math.max(...r.legs), s.units),
    });
    details.appendChild(summary);
    const ol = document.createElement('ol');
    r.systems.forEach((sys, k) => {
      const li = document.createElement('li');
      const n = document.createElement('span');
      n.textContent = this.sysName(sys);
      li.appendChild(n);
      if (k > 0) {
        const dist = document.createElement('span');
        dist.className = 'sub';
        dist.textContent = t('route.legDistance', { dist: formatDistance(r.legs[k - 1], s.units) });
        li.appendChild(dist);
      }
      li.addEventListener('click', () => this.focusOn(d.systems[sys].primary));
      ol.appendChild(li);
    });
    details.appendChild(ol);
    routeEl.appendChild(details);
    const actions = document.createElement('div');
    actions.className = 'route-actions';
    const copy = document.createElement('button');
    copy.className = 'copy';
    copy.textContent = t('route.copy');
    copy.title = t('route.copyTitle');
    copy.addEventListener('click', () => void this.copyRoute());
    const fly = document.createElement('button');
    fly.className = 'fly';
    fly.textContent = t('route.fly');
    fly.addEventListener('click', () => this.startFlight());
    actions.append(copy, fly);
    routeEl.appendChild(actions);
  }

  private resize(): void {
    // The canvas is full-screen except while the phone options panel shrinks it to a preview.
    this.width = canvas.clientWidth || window.innerWidth;
    this.height = canvas.clientHeight || window.innerHeight;
    const pr = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    // A shrunken canvas (phone options preview) keeps roughly the full-screen scale, as a window
    // onto the middle of the map rather than a tiny copy of it.
    this.camera.zoom = THREE.MathUtils.clamp(window.innerHeight / this.height, 1, 2);
    this.camera.updateProjectionMatrix();
    this.routeMat.resolution.set(this.width, this.height);
    const u = this.stars.uniforms;
    u.uPixelRatio.value = pr;
    if (this.sky) this.sky.uniforms.uPixelRatio.value = pr;
    u.uViewScale.value = (this.height * pr * this.camera.zoom) / (2 * Math.tan(THREE.MathUtils.degToRad(FOV) / 2));
  }
}

start();
