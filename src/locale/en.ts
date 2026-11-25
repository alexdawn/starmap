/**
 * Every user-facing string in the app. Add a language by copying this file and passing it to
 * `setLocale` in i18n.ts. `{name}` placeholders are filled by `t(key, { name })`; entries with
 * `one`/`other` are plurals chosen by the `n` parameter.
 *
 * Strings ending in `Html` are inserted as HTML (trusted, authored here only).
 */
export const en = {
  app: {
    title: 'Local Star Map',
    loading: 'Loading stars…',
    loadingPercent: 'Loading stars… {pct}%',
    loadingBytes: 'Loading stars… {mb} MB',
    loadError: 'Couldn’t load the star data: {error}',
    searchPlaceholder: 'Search stars…',
    close: 'Close',
    creditsHtml:
      'Star data (CC BY-SA 4.0): <a href="https://codeberg.org/astronexus/athyg" target="_blank" rel="noopener">AT-HYG</a> ' +
      'by David Nash, merged with GCNS (Smart+ 2021) &amp; CNS5 (Golovin+ 2023) via ' +
      '<a href="https://doi.org/10.26093/cds/vizier" target="_blank" rel="noopener">VizieR, CDS</a>. ' +
      'Uses data from ESA <a href="https://www.cosmos.esa.int/gaia" target="_blank" rel="noopener">Gaia</a>, processed by ' +
      '<a href="https://www.cosmos.esa.int/web/gaia/dpac/consortium" target="_blank" rel="noopener">DPAC</a>; also Hipparcos &amp; Tycho-2. ' +
      'Exoplanets: <a href="https://exoplanetarchive.ipac.caltech.edu/" target="_blank" rel="noopener">NASA Exoplanet Archive</a>. ' +
      'Constellation figures: <a href="https://github.com/Stellarium/stellarium/tree/master/skycultures/modern" target="_blank" rel="noopener">Stellarium</a> (CC BY-SA 4.0).',
  },

  info: {
    system: 'System',
    systemValue: '{name} · {n} stars',
    catalogueName: 'Catalogue name',
    spectralType: 'Spectral type',
    type: 'Type',
    whiteDwarf: 'White dwarf (candidate)',
    brownDwarf: 'Brown dwarf (likely)',
    absMag: 'Abs. magnitude',
    luminosity: 'Luminosity',
    fromSol: 'From Sol',
    location: 'Location',
    youAreHere: 'You are here',
    faction: 'Faction',
    factionTerritory: '{name} (territory)',
    summaryFromSol: '{dist} from Sol',
    planets: 'Known planets',
    summaryPlanets: { one: '1 planet', other: '{n} planets' },
    planetsOf: 'Planets of {host}',
    planetMass: '{mass}',
    planetMassMin: '≥{mass}',
    planetDiscovery: '{method}, {year}',
    days: 'd',
    years: 'yr',
    showDetails: 'Show details',
    hideDetails: 'Hide details',
    jumpTo: 'Jump to',
    jumpToTitle: 'Move your location here instantly (M or double-click)',
    routeTo: 'Route to',
    routeToTitle: 'Plot a route here from your location',
    flyTo: 'Fly to',
    flyToTitle: 'Fly the route here from your location (F)',
    lore: 'Lore',
    loreTitle: 'Read this system’s lore',
    sol: '⌂ Sol',
    solTitle: 'Return to Sol (S)',
  },

  route: {
    heading: 'Route',
    youAreAt: 'You are at {here}.',
    idleHint: 'Tap a star to plot a route to it. Jump to moves you there instantly.',
    fromTo: '{from} → {to}',
    off: 'Auto-plotting is off: press Route to, or turn it on in Options → Routing.',
    plotting: 'Plotting route…',
    copy: 'Copy',
    copyTitle: 'Copy the route as text',
    copyHeader: 'Route {from} → {to}: {jumps}, {total}',
    copyLine: '{n}. {name} (+{dist})',
    jumps: { one: '1 jump', other: '{n} jumps' },
    summary: '{jumps} · {total} · longest {longest}',
    waypoints: 'Waypoints',
    legDistance: '+{dist}',
    fly: '▶ Fly route',
    errors: {
      unknown: 'Unknown start or destination.',
      same: 'You are already there.',
      gaveUp: 'No route found in time. The destination may be out of reach with these settings: try a longer max jump or a smaller clearance.',
      noRoute: 'No route with jumps of {maxJump} or less that keeps clear of other stars’ gravity wells. Try a longer max jump or a smaller clearance.',
      worker: 'The route planner stopped unexpectedly: {detail}',
    },
  },

  labels: {
    sol: 'Sol',
    solPointer: 'Sol {dist}',
    youAreHere: 'you are here',
    waypoint: '{n}',
    waypointDist: '{n}: +{dist}',
    feature: '{kind} · {dist}',
    featureFar: '{kind} · {dist}, beyond the map',
  },

  compass: {
    coreward: 'Coreward',
    spinward: 'Spinward',
    rimward: 'Rimward',
    trailing: 'Trailing',
    degrees: '{deg}°',
  },

  featureKinds: {
    openCluster: 'Open cluster',
    movingGroup: 'Moving group',
    obAssociation: 'OB association',
    neutronStar: 'Neutron star',
    pulsar: 'Pulsar',
    planetaryNebula: 'Planetary nebula',
    nebula: 'Nebula',
    blackHole: 'Black hole',
  },

  flight: {
    leg: 'Leg {n} of {total}: {from} → {to} · {dist}',
    speed: 'β {beta} · γ {gamma}',
    time: 'At {cruise}c: this leg {leg} y (ship {legShip} y) · whole route {total} y (ship {totalShip} y)',
    stop: 'Stop (Esc)',
    needRoute: 'Nothing to fly yet: tap a star to plot a route from your location.',
  },

  legend: {
    heading: 'Factions',
    systems: { one: '1 system', other: '{n} systems' },
    collapse: 'Hide the faction list',
    expand: 'Show the faction list',
    toggleFaction: 'Show or hide {name} on the map',
    unaligned: 'Unaligned',
    listSystems: 'List the systems of {name}',
    filter: 'Filter systems…',
    noMatch: 'No systems match.',
  },

  presets: {
    custom: 'Custom',
    builtin: {
      default: 'Default',
      clean: 'Clean',
      survey: 'Wide survey',
      earthSky: 'Sky from Earth',
      planets: 'Planet hunting',
      campaign: 'Campaign',
    },
    user: '★ {name}',
    applied: 'View: {name}',
    saved: 'Saved preset "{name}"',
    deleted: 'Deleted preset "{name}"',
    needName: 'Type a name for the preset first',
    cantDelete: 'Built-in presets can\'t be deleted',
  },

  toast: {
    loreLoaded: { one: 'Loaded {title}: 1 system', other: 'Loaded {title}: {n} systems' },
    loreNotFound: '{message} · not found: {names}',
    loreCleared: 'Cleared all lore. Pick a file under Options → Lore to bring it back.',
    reset: 'Options reset to defaults',
    linkCopied: 'Link to this view copied',
    routeCopied: 'Route copied',
    copyFailed: 'Couldn’t copy (the browser blocked the clipboard)',
  },

  options: {
    title: 'Options',
    prev: 'Previous page',
    next: 'Next page',
    page: 'Page {n} of {total}: {name}',
    pages: {
      general: 'General',
      display: 'Display',
      range: 'Range (pc)',
      radar: 'Radar',
      routing: 'Routing',
      fly: 'Fly-through',
      lore: 'Lore',
      territory: 'Territory',
    },
    general: {
      overlays: 'Show overlays (O)',
      showSol: 'Always show Sol',
      returnToSol: 'Return to Sol (S)',
      viewFromEarth: 'View the sky from Earth (E)',
      copyLink: 'Copy link to this view',
      shortcuts: 'Keyboard shortcuts (?)',
      reset: 'Reset all options',
      hideFocus: 'Hide the focused star',
      preset: 'Preset (P cycles)',
      presetName: 'New preset name',
      savePreset: 'Save current view as preset',
      deletePreset: 'Delete this preset',
    },
    display: {
      colour: 'Star colours',
      luminosity: 'Size by luminosity',
      starSize: 'Star size',
      nearFade: 'Fade near camera',
      units: 'Units',
      parsecs: 'Parsecs',
      lightYears: 'Light years',
      labelDistances: 'Distances on labels',
      labelFilter: 'Label stars',
      labelAll: 'All',
      labelHabitable: 'Habitable (F–K dwarfs)',
      labelPlanets: 'With planets',
      labelNone: 'None',
      features: 'Clusters',
      landmarks: 'Distant landmarks',
      planetTags: 'Tag planet hosts',
      sky: 'Background sky (>100 pc)',
      skyLabels: 'Bright star names (from Earth)',
      constellations: 'Constellations (3D)',
      constellationNames: 'Constellation names',
    },
    range: {
      scale: 'Scale all',
      visible: 'Visible stars',
      radar: 'Radar & lines',
      labels: 'Labels',
      maxLabels: 'Max labels',
      magLimit: 'Abs. mag limit',
    },
    radar: {
      disk: 'Compass disk',
      compass: 'Compass',
      names: 'Names',
      degrees: 'Degrees',
      off: 'Off',
      rings: 'Distance rings',
      ringLabels: 'Ring labels',
      stems: 'Stems & feet',
      disks: 'Star disks',
      diskSize: 'Disk size',
      radial: 'Radial lines',
      alongPlane: 'Along plane',
      direct: 'Direct to star',
    },
    routing: {
      maxJump: 'Max jump (pc)',
      clearance: 'Star clearance (pc)',
      clearanceScale: 'Clearance',
      scaleMass: 'Scale with mass',
      scaleSqrt: 'Scale with √mass',
      scaleNone: 'Same for all',
      prefer: 'Prefer',
      shortest: 'Shortest distance',
      fewest: 'Fewest jumps',
      autoRoute: 'Auto-plot route to focus',
      jumpHere: 'Jump here (M / double-click)',
    },
    fly: {
      go: '▶ Fly route (F)',
      speed: 'Speed (fraction of c)',
      legSeconds: 'Seconds per leg',
      routeLine: 'Show route line',
      labels: 'Label nearby stars',
      aberration: 'Aberration',
      doppler: 'Doppler shift & beaming',
      streaks: 'Warp streaks',
      streakLength: 'Streak length',
    },
    lore: {
      source: 'Lore',
      none: 'None',
      loadedFile: 'Loaded: {name}',
      highlights: 'Highlight lore systems',
      labelRadius: 'Label lore within (pc)',
      maxLabels: 'Max lore labels',
      help: 'Lore format help…',
      load: 'Load lore file…',
      template: 'Download template',
      clear: 'Clear all lore',
    },
    territory: {
      reach: 'Reach per influence (pc)',
      legend: 'Show faction legend',
      tint: '(i) Tint stars',
      disk: '(ii) Slice on disk',
      shells: '(iii) 3D borders',
      opacity: 'Border opacity',
    },
  },

  loreTemplate: {
    title: 'My Campaign',
    comment: '<!-- One "# Name" section per system. Optional "name:" renames it on the map, "tags:" adds coloured chips, "faction:" colours its label and claims territory. -->',
    body: 'Describe this system…',
  },

  shortcuts: {
    html: `<h2>Keyboard shortcuts</h2>
<dl class="keys">
  <dt><kbd>S</kbd> / <kbd>Home</kbd></dt><dd>Return to Sol</dd>
  <dt><kbd>E</kbd></dt><dd>View the sky from Earth</dd>
  <dt><kbd>/</kbd></dt><dd>Search stars</dd>
  <dt><kbd>M</kbd> / double-click</dt><dd>Jump here (move your location to the focus)</dd>
  <dt><kbd>F</kbd></dt><dd>Fly the route (again to stop)</dd>
  <dt><kbd>Esc</kbd></dt><dd>Stop flying, close dialogs</dd>
  <dt><kbd>P</kbd> / <kbd>Shift</kbd>+<kbd>P</kbd></dt><dd>Next / previous view preset</dd>
  <dt><kbd>O</kbd></dt><dd>Show or hide overlays</dd>
  <dt><kbd>H</kbd></dt><dd>Show or hide the options panel</dd>
  <dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Page through the options (when focused)</dd>
  <dt><kbd>?</kbd></dt><dd>This list</dd>
</dl>
<h3>Mouse and touch</h3>
<dl class="keys">
  <dt>Drag</dt><dd>Orbit the focused star</dd>
  <dt>Scroll / pinch</dt><dd>Zoom</dd>
  <dt>Click / tap a star</dt><dd>Focus it and plot a route</dd>
</dl>`,
  },

  loreHelp: {
    html: `
<h2>Lore files</h2>
<p>One Markdown (<code>.md</code>) file holds a whole campaign. Load it from <b>Options → Lore</b>,
  drag it onto the map, or ship it as <code>public/lore/lore.md</code>.</p>
<pre><code>title: The Outer Reach
tag capital: #ffd166
tag danger: #ef476f
faction Terran Compact: #4cc3ef

# Alpha Centauri
name: Centauri Reach
tags: capital, shipyard
faction: Terran Compact
influence: 1.5

The first colony. **Bold**, *italic*,
[links](https://example.com), lists…</code></pre>
<h3>Structure</h3>
<ul>
  <li><b>Preamble</b> (optional, before the first heading): <code>title:</code>, <code>tag &lt;name&gt;: &lt;colour&gt;</code>
    and <code>faction &lt;name&gt;: &lt;colour&gt;</code>.</li>
  <li><b><code># Name</code></b> starts a system. Use any star or system name from the map (search to check),
    or a Gaia id such as <code># Gaia DR3 1234567890</code>. Headings that don’t match are listed when the file loads.</li>
  <li><b><code>name:</code></b> renames the system everywhere: labels, search and routes.</li>
  <li><b><code>tags:</code></b> comma-separated, shown as coloured chips in the lore panel; tags without a colour get one automatically.
    A <code>capital</code> tag doubles the system’s label priority.</li>
  <li><b><code>faction:</code></b> who controls the system. Territory spreads around claimed systems
    (Options → Territory) and borders fall where neighbouring factions’ influence balances. Labels take the faction’s colour;
    systems without a faction get a hollow ◇ and an <i>Unaligned</i> row in the legend.</li>
  <li><b><code>influence:</code></b> reach multiplier, default 1. Reach = influence × <i>Reach per influence</i> (3 pc by default).
    Higher influence also wins label space.</li>
</ul>
<h3>Body Markdown</h3>
<ul>
  <li>Paragraphs, <code>**bold**</code>, <code>*italic*</code>, <code>\`code\`</code>, <code>&gt; quotes</code></li>
  <li>Lists (<code>-</code> or <code>1.</code>), sub-headings (<code>##</code>, <code>###</code>), tables</li>
  <li>Links open in a new tab; images via <code>![alt](https://…)</code></li>
  <li>Scripts and embedded HTML are removed for safety.</li>
</ul>
<p class="hint">Highlighted systems are always labelled within the visible-stars range and ignore the magnitude filter.
  <b>Download template</b> gives you a starter file for the stars around your focus.</p>`,
  },
};

export type Strings = typeof en;
