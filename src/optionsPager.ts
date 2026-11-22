import type GUI from 'lil-gui';
import { t } from './i18n';

const PAGE_KEY = 'starmap.optionsPage.v1';

/**
 * Turns a lil-gui root whose children are folders into a pager: one folder at a time, with
 * ‹ › arrows, the page name and a row of pips (one per page, clickable). Arrow keys page
 * while the panel has focus.
 */
export class OptionsPager {
  private index = 0;
  private readonly titleEl: HTMLSpanElement;
  private readonly pips: HTMLButtonElement[] = [];

  constructor(
    gui: GUI,
    private readonly pages: { folder: GUI; name: string }[],
  ) {
    const nav = document.createElement('div');
    nav.className = 'pager';
    const arrow = (cls: string, glyph: string, label: string, step: number) => {
      const b = document.createElement('button');
      b.className = `pager-arrow ${cls}`;
      b.textContent = glyph;
      b.setAttribute('aria-label', label);
      b.addEventListener('click', () => this.show(this.index + step));
      return b;
    };
    const mid = document.createElement('div');
    mid.className = 'pager-mid';
    this.titleEl = document.createElement('span');
    this.titleEl.className = 'pager-title';
    const pipRow = document.createElement('div');
    pipRow.className = 'pips';
    pages.forEach((p, k) => {
      const pip = document.createElement('button');
      pip.className = 'pip';
      pip.setAttribute('aria-label', t('options.page', { n: k + 1, total: pages.length, name: p.name }));
      pip.addEventListener('click', () => this.show(k));
      this.pips.push(pip);
      pipRow.appendChild(pip);
    });
    mid.append(this.titleEl, pipRow);
    nav.append(arrow('prev', '‹', t('options.prev'), -1), mid, arrow('next', '›', t('options.next'), 1));
    gui.$children.prepend(nav);

    for (const { folder } of pages) {
      folder.open();
      folder.domElement.classList.add('options-page');
    }
    gui.domElement.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') this.show(this.index - 1);
      if (e.key === 'ArrowRight') this.show(this.index + 1);
    });

    let saved = 0;
    try { saved = Number(localStorage.getItem(PAGE_KEY)) || 0; } catch { /* no storage */ }
    this.show(saved);
  }

  show(k: number): void {
    const n = this.pages.length;
    this.index = ((k % n) + n) % n; // wrap around
    this.pages.forEach(({ folder }, j) => { folder.domElement.hidden = j !== this.index; });
    this.pips.forEach((pip, j) => pip.classList.toggle('active', j === this.index));
    this.titleEl.textContent = this.pages[this.index].name;
    try { localStorage.setItem(PAGE_KEY, String(this.index)); } catch { /* no storage */ }
  }
}
