import { marked } from 'marked';
import DOMPurify from 'dompurify';
import type { StarData } from './data';
import { t } from './i18n';

/**
 * Lore pack format (Markdown, one file for a whole campaign):
 *
 *   title: The Outer Reach            <- optional preamble, before the first heading
 *   tag capital: #ffd166              <- optional tag colours
 *   tag danger: #ef476f
 *   faction Terran Compact: #4cc3ef   <- optional faction colours
 *
 *   # Sirius                          <- real star or system name (case-insensitive)
 *   name: New Avalon                  <- optional: rename it on the map
 *   tags: capital, shipyard           <- optional: coloured chips in the lore panel
 *   faction: Terran Compact           <- optional: territory owner
 *   influence: 2                      <- optional: reach multiplier (default 1)
 *
 *   Any Markdown: paragraphs, lists, **bold**, links, images…
 */
export interface LoreEntry {
  heading: string;
  system: number;
  name?: string;
  tags: string[];
  faction?: string; // lower-cased key into LorePack.factions
  influence: number;
  html: string; // sanitised
}

export interface Faction {
  name: string; // display name as first written
  color: string;
}

export interface LorePack {
  title?: string;
  source: string; // where it came from, for the UI
  tagColors: Map<string, string>;
  factions: Map<string, Faction>; // by lower-cased name
  entries: Map<number, LoreEntry>; // by system index
  unmatched: string[];
}

const PALETTE = ['#ffd166', '#06d6a0', '#ef476f', '#7aa2ff', '#c77dff', '#ff9f1c', '#2ec4b6', '#f15bb5'];

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

function renderMarkdown(md: string): string {
  return DOMPurify.sanitize(marked.parse(md, { async: false }) as string);
}


export function parseLore(text: string, data: StarData, source: string): LorePack {
  const pack: LorePack = { source, tagColors: new Map(), factions: new Map(), entries: new Map(), unmatched: [] };
  const lines = text.replace(/\r\n?/g, '\n').split('\n');

  let i = 0;
  for (; i < lines.length && !/^#\s/.test(lines[i]); i++) {
    const line = lines[i].trim();
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^title:\s*(.+)$/i))) pack.title = m[1].trim();
    else if ((m = line.match(/^tag\s+([^:]+):\s*(\S+)/i))) pack.tagColors.set(m[1].trim().toLowerCase(), m[2]);
    else if ((m = line.match(/^faction\s+([^:]+):\s*(\S+)/i))) pack.factions.set(m[1].trim().toLowerCase(), { name: m[1].trim(), color: m[2] });
  }

  while (i < lines.length) {
    const heading = lines[i].replace(/^#\s+/, '').trim();
    i++;
    const meta: { name?: string; tags: string[]; faction?: string; influence: number } = { tags: [], influence: 1 };
    // Metadata lines directly under the heading (blank lines allowed between them).
    for (; i < lines.length; i++) {
      const line = lines[i].trim();
      let m: RegExpMatchArray | null;
      if (!line) continue;
      if ((m = line.match(/^name:\s*(.+)$/i))) meta.name = m[1].trim();
      else if ((m = line.match(/^tags?:\s*(.*)$/i))) meta.tags = m[1].split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
      else if ((m = line.match(/^faction:\s*(.+)$/i))) {
        const name = m[1].trim();
        meta.faction = name.toLowerCase();
        if (!pack.factions.has(meta.faction)) pack.factions.set(meta.faction, { name, color: '' });
      } else if ((m = line.match(/^influence:\s*([\d.]+)/i))) meta.influence = Math.max(0.05, Number(m[1]) || 1);
      else break;
    }
    const body: string[] = [];
    for (; i < lines.length && !/^#\s/.test(lines[i]); i++) body.push(lines[i]);

    const star = data.findStar(heading);
    const system = star >= 0 ? data.system[star] : undefined;
    if (system === undefined) {
      pack.unmatched.push(heading);
      continue;
    }
    pack.entries.set(system, { heading, system, name: meta.name, tags: meta.tags, faction: meta.faction, influence: meta.influence, html: renderMarkdown(body.join('\n')) });
  }

  // Factions without an explicit colour get one from a separate palette.
  const factionPalette = ['#4cc3ef', '#ff6b6b', '#9b87f5', '#3ddc97', '#ffb347', '#f78fb3', '#e3d26f', '#5eead4'];
  let nf = 0;
  for (const f of pack.factions.values()) if (!f.color) f.color = factionPalette[nf++ % factionPalette.length];

  // Assign palette colours to tags without an explicit colour, in order of first use.
  let next = 0;
  for (const e of pack.entries.values()) {
    for (const t of e.tags) {
      if (!pack.tagColors.has(t)) pack.tagColors.set(t, PALETTE[next++ % PALETTE.length]);
    }
  }
  return pack;
}

/** Colour for systems with no faction (labels, legend row). */
export const UNALIGNED_COLOR = '#aab4c3';

/** Map colour of a lore system: its faction's colour, or the neutral unaligned colour. (Tags keep their own colours as chips.) */
export function entryColor(pack: LorePack, e: LoreEntry): string {
  return (e.faction && pack.factions.get(e.faction)?.color) || UNALIGNED_COLOR;
}

/** Label priority weight: influence, doubled for capitals. */
export function entryWeight(e: LoreEntry): number {
  return e.influence * (e.tags.includes('capital') ? 2 : 1);
}

/** A starter file listing the systems nearest the focus, for GMs to fill in. */
export function loreTemplate(data: StarData, systems: number[]): string {
  const out = [
    `title: ${t('loreTemplate.title')}`,
    'tag capital: #ffd166',
    'tag danger: #ef476f',
    'faction Terran Compact: #4cc3ef',
    '',
    t('loreTemplate.comment'),
    '',
  ];
  for (const s of systems) {
    out.push(`# ${data.systems[s].name}`, 'name: ', 'tags: ', 'faction: ', 'influence: 1', '', t('loreTemplate.body'), '');
  }
  return out.join('\n');
}

const STORAGE_KEY = 'starmap.lore.v1';

export function saveLoreText(text: string | null, source = ''): void {
  try {
    if (text === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify({ text, source }));
  } catch {
    /* storage unavailable (private mode, itch iframe settings): lore just won't persist */
  }
}

export function loadSavedLoreText(): { text: string; source: string } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as { text: string; source: string }) : null;
  } catch {
    return null;
  }
}

const SOURCE_KEY = 'starmap.loreSource.v1';

/** Which lore is active: none, one of the bundled files, or the file the user loaded. */
export type LoreSource = { kind: 'none' } | { kind: 'bundled'; file: string } | { kind: 'loaded' };

export function saveLoreSource(src: LoreSource): void {
  try { localStorage.setItem(SOURCE_KEY, JSON.stringify(src)); } catch { /* no storage */ }
}

export function loadLoreSource(): LoreSource | null {
  try {
    const raw = localStorage.getItem(SOURCE_KEY);
    return raw ? (JSON.parse(raw) as LoreSource) : null;
  } catch {
    return null;
  }
}

export interface BundledLore { file: string; title: string }

/**
 * Lore files shipped in public/lore/, listed in public/lore/index.json as
 * `[{ "file": "lore.md", "title": "Example campaign" }]` (static hosts can't list a folder).
 * Without the manifest, a lone lore.md is assumed.
 */
export async function fetchLoreManifest(): Promise<BundledLore[]> {
  try {
    const res = await fetch('./lore/index.json');
    if (res.ok && !/html/.test(res.headers.get('content-type') ?? '')) {
      const list = (await res.json()) as BundledLore[];
      if (Array.isArray(list)) return list.filter((x) => typeof x?.file === 'string').map((x) => ({ file: x.file, title: x.title || x.file }));
    }
  } catch { /* fall through */ }
  return (await fetchBundledLore('lore.md')) ? [{ file: 'lore.md', title: 'lore.md' }] : [];
}

/** A lore file bundled with the build under public/lore/. */
export async function fetchBundledLore(file: string): Promise<string | null> {
  try {
    const res = await fetch(`./lore/${encodeURIComponent(file)}`);
    if (!res.ok) return null;
    const text = await res.text();
    // Dev servers answer unknown paths with index.html; ignore that.
    return /^\s*<!doctype html/i.test(text) ? null : text;
  } catch {
    return null;
  }
}
