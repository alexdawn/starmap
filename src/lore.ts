import { marked } from 'marked';
import DOMPurify from 'dompurify';
import type { StarData } from './data';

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
 *   tags: capital, shipyard           <- optional: highlight colour comes from the first tag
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
const DEFAULT_COLOR = '#ffd166';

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

export function entryColor(pack: LorePack, e: LoreEntry): string {
  return (e.tags.length && pack.tagColors.get(e.tags[0])) || DEFAULT_COLOR;
}

/** A starter file listing the systems nearest the focus, for GMs to fill in. */
export function loreTemplate(data: StarData, systems: number[]): string {
  const out = [
    'title: My Campaign',
    'tag capital: #ffd166',
    'tag danger: #ef476f',
    'faction Terran Compact: #4cc3ef',
    '',
    '<!-- One "# Name" section per system. Optional "name:" renames it on the map, "tags:" highlights it. -->',
    '',
  ];
  for (const s of systems) {
    out.push(`# ${data.systems[s].name}`, 'name: ', 'tags: ', 'faction: ', 'influence: 1', '', 'Describe this system…', '');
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

/** Lore bundled with the build at public/lore/lore.md (optional). */
export async function fetchBundledLore(): Promise<string | null> {
  try {
    const res = await fetch('./lore/lore.md');
    if (!res.ok) return null;
    const text = await res.text();
    // Dev servers answer unknown paths with index.html; ignore that.
    return /^\s*<!doctype html/i.test(text) ? null : text;
  } catch {
    return null;
  }
}
