import { en, type Strings } from './locale/en';

type Plural = { one: string; other: string };
type Params = Record<string, string | number>;

/** Dotted paths to every string or plural in the locale, e.g. 'info.jumpTo'. */
type Path<T> = {
  [K in keyof T & string]: T[K] extends string ? K : T[K] extends Plural ? K : `${K}.${Path<T[K]>}`;
}[keyof T & string];
export type StringKey = Path<Strings>;

let strings: Strings = en;
let lang = 'en';
let rules = new Intl.PluralRules(lang);

/** Switch language (pass another object shaped like `en`). */
export function setLocale(code: string, table: Strings): void {
  strings = table;
  lang = code;
  rules = new Intl.PluralRules(code);
  document.documentElement.lang = code;
}

function lookup(key: string): string | Plural | undefined {
  let node: unknown = strings;
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return node as string | Plural | undefined;
}

/** Translate `key`, filling `{placeholders}` from `params`. Plurals pick their form from `params.n`. */
export function t(key: StringKey, params?: Params): string {
  const entry = lookup(key);
  let text: string;
  if (entry === undefined) {
    console.warn(`missing string: ${key}`);
    text = key;
  } else if (typeof entry === 'string') {
    text = entry;
  } else {
    const n = Number(params?.n ?? 0);
    text = rules.select(n) === 'one' ? entry.one : entry.other;
  }
  return params ? text.replace(/\{(\w+)\}/g, (m, p: string) => (p in params ? String(params[p]) : m)) : text;
}

/**
 * Fill static markup: `data-i18n` sets text, `data-i18n-html` sets (trusted) HTML,
 * `data-i18n-placeholder` / `data-i18n-title` / `data-i18n-aria` set those attributes.
 */
export function applyStaticStrings(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n as StringKey); });
  root.querySelectorAll<HTMLElement>('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml as StringKey); });
  root.querySelectorAll<HTMLElement>('[data-i18n-placeholder]').forEach((el) => el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder as StringKey)));
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle as StringKey); });
  root.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nAria as StringKey)));
  document.title = t('app.title');
}
