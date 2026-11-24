export type Units = 'pc' | 'ly';
export type CompassMode = 'names' | 'degrees' | 'off';
export type RadialMode = 'off' | 'plane' | 'direct';
export type RoutePreference = 'distance' | 'jumps';
export type ClearanceScale = 'none' | 'sqrt' | 'mass';
export type LabelFilter = 'all' | 'habitable' | 'planets';

export interface Settings {
  // Master toggles
  overlays: boolean; // disk, stems, star disks, radial lines and star labels
  showSol: boolean; // always draw/label Sol, with a line and off-screen pointer to it
  // Display
  colour: boolean;
  luminosity: boolean;
  starSize: number;
  nearFade: number; // 0 = off, 1 = fade everything between camera and focus
  units: Units;
  labelDistances: boolean; // distance suffix on star labels
  labelFilter: LabelFilter; // which stars get name labels (the focus, lore and route stars always do)
  features: boolean; // clusters inside the map
  landmarks: boolean; // notable objects beyond the map edge
  planetTags: boolean; // ring and label mark on stars with known exoplanets
  sky: boolean; // background layer: naked-eye stars beyond the map
  skyLabels: boolean; // names of the brightest background stars
  // Range (all in parsecs)
  visibleRadius: number;
  radarRadius: number;
  labelRadius: number;
  maxLabels: number;
  magLimit: number; // hide stars with absolute magnitude fainter than this
  // Radar
  disk: boolean;
  rings: boolean;
  ringLabels: boolean;
  compass: CompassMode;
  stems: boolean;
  disks: boolean;
  diskSize: number;
  radial: RadialMode;
  // Lore
  loreHighlights: boolean;
  // Territory (factions from lore)
  territoryReach: number; // pc reach of an influence-1 system
  legend: boolean; // faction legend panel
  territoryTint: boolean; // (i) tint stars and disks
  territoryDisk: boolean; // (ii) slice on the compass disk
  territoryShells: boolean; // (iii) 3D border shells
  shellOpacity: number;
  // Fly-through
  flyBeta: number; // cruise speed as a fraction of c (drives the relativistic effects)
  flyLegSeconds: number; // animation pacing per leg
  flyRouteLine: boolean; // draw the route while flying
  flyLabels: boolean; // label stars near the ship while flying
  aberration: boolean;
  doppler: boolean;
  streaks: boolean;
  streakLength: number;
  // Routing
  autoRoute: boolean; // plot a route from the current location to the focus
  maxJump: number; // pc
  clearance: number; // pc, for a 1 M☉ system when scaled
  clearanceScale: ClearanceScale;
  prefer: RoutePreference;
}

export const PC_TO_LY = 3.26156;

export function defaultSettings(maxDist: number): Settings {
  return {
    overlays: true,
    showSol: true,
    colour: true,
    luminosity: true,
    starSize: 1,
    nearFade: 0.5,
    units: 'pc',
    labelDistances: false,
    labelFilter: 'all',
    features: true,
    landmarks: true,
    planetTags: true,
    sky: true,
    skyLabels: true,
    visibleRadius: Math.min(maxDist, 100),
    radarRadius: 5,
    labelRadius: 5,
    maxLabels: 40,
    magLimit: 20,
    disk: true,
    rings: true,
    ringLabels: true,
    compass: 'names',
    stems: true,
    disks: true,
    diskSize: 1,
    radial: 'off',
    loreHighlights: true,
    territoryReach: 3,
    legend: true,
    territoryTint: true,
    territoryDisk: true,
    territoryShells: false,
    shellOpacity: 0.5,
    flyBeta: 0.9,
    flyLegSeconds: 3,
    flyRouteLine: true,
    flyLabels: true,
    aberration: true,
    doppler: true,
    streaks: true,
    streakLength: 1,
    autoRoute: true,
    maxJump: 2.5,
    clearance: 0.3,
    clearanceScale: 'mass',
    prefer: 'distance',
  };
}

export function formatDistance(pc: number, units: Units): string {
  const v = units === 'ly' ? pc * PC_TO_LY : pc;
  const digits = v < 10 ? 2 : v < 100 ? 1 : 0;
  return `${v.toFixed(digits)} ${units}`;
}

/** JS mirror of the star shader's near-camera fade so labels and picking agree with what is drawn. */
export function nearAlpha(depth: number, camDist: number, nearFade: number): number {
  const t = camDist * nearFade;
  if (t <= 0) return 1;
  const e0 = t * 0.35;
  const x = Math.min(1, Math.max(0, (depth - e0) / (t - e0)));
  return x * x * (3 - 2 * x);
}
