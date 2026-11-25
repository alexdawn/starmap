import { defaultSettings, type Settings } from './settings';

const STORE_KEY = 'starmap.presets.v1';

/** Route-finding rules are not part of a "view", so presets leave them alone. */
const NOT_IN_PRESETS: (keyof Settings)[] = ['autoRoute', 'maxJump', 'clearance', 'clearanceScale', 'prefer'];

export type ViewSettings = Partial<Settings>;

export function isViewSetting(key: string): boolean {
  return !(NOT_IN_PRESETS as string[]).includes(key);
}

/** Built-in presets, as changes from the defaults (ids are locale keys under presets.builtin). */
export const BUILTIN_PRESETS: { id: 'default' | 'clean' | 'survey' | 'earthSky' | 'planets' | 'campaign'; values: ViewSettings }[] = [
  { id: 'default', values: {} },
  {
    id: 'clean',
    values: { rings: false, ringLabels: false, stems: false, disks: false, compass: 'off', radial: 'off', features: false, landmarks: false, maxLabels: 20 },
  },
  { id: 'survey', values: { radarRadius: 15, labelRadius: 15, maxLabels: 80, diskSize: 1.5 } },
  {
    // The night sky as seen from Sol (the "View from Earth" button also flies the camera there):
    // only bright-star names, distant landmarks, constellations and the compass points for orientation.
    id: 'earthSky',
    values: {
      constellations: true, constellationNames: true, sky: true, skyLabels: true, landmarks: true, features: false,
      disk: false, stems: false, disks: false, radial: 'off', compass: 'names', labelFilter: 'none', hideFocus: true, showSol: false,
      nearFade: 0, loreHighlights: false, planetTags: false, legend: false, territoryTint: false, territoryShells: false, maxLabels: 80,
    },
  },
  { id: 'planets', values: { labelFilter: 'planets', planetTags: true, labelRadius: 20, maxLabels: 60 } },
  { id: 'campaign', values: { loreHighlights: true, legend: true, territoryTint: true, territoryDisk: true, territoryShells: true } },
];

/** The view part of `s` (everything except routing rules). */
export function viewOf(s: Settings): ViewSettings {
  const out: Record<string, unknown> = { ...s };
  for (const k of NOT_IN_PRESETS) delete out[k];
  return out as ViewSettings;
}

/** Full view settings for a preset: defaults, then the preset's values (unknown keys dropped). */
export function resolvePreset(values: ViewSettings, fullDraw: number): ViewSettings {
  const base = viewOf(defaultSettings(fullDraw));
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(values)) {
    if (k in base && typeof v === typeof (base as Record<string, unknown>)[k]) out[k] = v;
  }
  return out as ViewSettings;
}

export function loadUserPresets(): Record<string, ViewSettings> {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, ViewSettings>) : {};
  } catch {
    return {};
  }
}

export function saveUserPresets(presets: Record<string, ViewSettings>): void {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(presets)); } catch { /* no storage */ }
}
