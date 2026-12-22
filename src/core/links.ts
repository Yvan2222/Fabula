import { create } from 'zustand';
import { api } from './api';
import { useSchemes } from './schemes';
import { useApp } from './store';
import { catalogOf, kindOf, stemOf } from './tree';
import type { Entry, Link } from './types';
import { cardAt } from './world';

/*
 * Ссылки в тексте, как в Obsidian: `[[Спор чародеев]]`, `[[Основная линия/Спор чародеев|спор]]`,
 * `![[Удар кристалла.wav]]`, `![[Кадры боя|мини]]`.
 *
 * Правило поиска цели то же, что в ядре (`src-tauri/src/links.rs`): конец пути внутри проекта,
 * регистр не важен, без расширения подходит и заметка `.md`. Из нескольких путей берётся самый
 * короткий, при равной длине — первый по алфавиту.
 */

/** Ссылка в тексте. `from`–`to` — вся ссылка со скобками, `tFrom`–`tTo` — её цель. `extra` — то, что после `|`. */
export interface LinkAt { from: number; to: number; tFrom: number; tTo: number; embed: boolean; target: string; extra: string | null }

const LINK = /(!?)\[\[([^[\]|\n]+)(?:\|([^[\]\n]*))?\]\]/g;

/** Все ссылки в тексте. `offset` прибавляется к позициям: удобно для куска документа. */
export function parseLinks(text: string, offset = 0): LinkAt[] {
  const out: LinkAt[] = [];
  for (const m of text.matchAll(LINK)) {
    const raw = m[2]!;
    if (!raw.trim()) continue;
    const from = offset + m.index;
    const tFrom = from + m[1]!.length + 2;
    out.push({ from, to: from + m[0].length, tFrom, tTo: tFrom + raw.length, embed: m[1] === '!', target: norm(raw), extra: m[3] ?? null });
  }
  return out;
}

export const norm = (target: string) => target.trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
const last = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const length = (s: string) => [...s].length;
/** Скрытые файлы ядро в поиск целей не берёт, окно тоже. */
const seen = (p: string) => p.split('/').every((x) => !x.startsWith('.') && !x.startsWith('~$'));

/** Все пути проекта для поиска целей. */
export class Targets {
  private byName = new Map<string, string[]>();
  readonly dirs = new Set<string>();
  constructor(entries: readonly Entry[]) {
    for (const e of entries) {
      if (!seen(e.path)) continue;
      const key = last(e.path).toLowerCase();
      const list = this.byName.get(key);
      if (list) list.push(e.path); else this.byName.set(key, [e.path]);
      if (e.dir) this.dirs.add(e.path);
    }
  }

  /** Все пути, на которые подходит цель. `note` — подошла только заметка `.md`, а в ссылке расширения нет. */
  private fitting(target: string): { path: string; note: boolean }[] {
    const want = norm(target).toLowerCase();
    if (!want) return [];
    const note = `${want}.md`;
    const fits = (low: string, w: string) => low === w || (low.endsWith(w) && low[low.length - w.length - 1] === '/');
    const out: { path: string; note: boolean }[] = [];
    for (const path of new Set([...(this.byName.get(last(want)) ?? []), ...(this.byName.get(last(note)) ?? [])])) {
      const low = path.toLowerCase();
      if (fits(low, want)) out.push({ path, note: false });
      else if (fits(low, note)) out.push({ path, note: true });
    }
    return out;
  }
  matches(target: string): string[] {
    return this.fitting(target).map((f) => f.path);
  }

  /** Точное имя важнее заметки: `[[Рыцарь]]` ведёт на карточку «Рыцарь», а не на `Реплики/Рыцарь.md`. */
  resolve(target: string): string | null {
    let best: { path: string; note: boolean } | null = null;
    for (const f of this.fitting(target)) {
      const better = !best || (f.note !== best.note ? !f.note : length(f.path) !== length(best.path) ? length(f.path) < length(best.path) : f.path < best.path);
      if (better) best = f;
    }
    return best?.path ?? null;
  }

  /**
   * Самая короткая цель, которая ведёт только на этот путь. Тёзки внутри самого пути не мешают:
   * папка модели «рыцарь» в карточке «Рыцарь» без карточки не останется. У заметок `.md` расширение не пишем.
   */
  linkTo(path: string): string {
    const shown = path.toLowerCase().endsWith('.md') ? path.slice(0, -3) : path;
    const parts = shown.split('/');
    for (let k = 1; k <= parts.length; k++) {
      const target = parts.slice(-k).join('/');
      // Заметка `.md` с тем же именем точному имени не соперник: ссылка всё равно ведёт сюда.
      const fit = this.fitting(target).filter((f) => !f.path.startsWith(`${path}/`));
      const exact = fit.some((f) => f.path === path && !f.note);
      const all = fit.filter((f) => !exact || !f.note).map((f) => f.path);
      if (all.length === 1 && all[0] === path && this.resolve(target) === path) return target;
    }
    return shown;
  }
}

const cache = new WeakMap<readonly Entry[], Targets>();
export function targetsOf(entries: readonly Entry[] = useApp.getState().entries): Targets {
  let t = cache.get(entries);
  if (!t) cache.set(entries, (t = new Targets(entries)));
  return t;
}
export const resolveLink = (target: string) => targetsOf().resolve(target);
export const linkTo = (path: string) => targetsOf().linkTo(path);

/* Что за цель */

export type LinkKind = 'node' | 'card' | 'sound' | 'frame' | 'picture' | 'note' | 'folder' | 'file';
/** Нода, карточка, звук, кадр раскадровки, картинка или видео из других мест, заметка, папка, прочий файл. */
export function kindOfTarget(path: string, dirs: ReadonlySet<string> = targetsOf().dirs): LinkKind {
  if (useSchemes.getState().places.has(path)) return 'node';
  if (cardAt(path)) return 'card';
  const dir = dirs.has(path);
  if (catalogOf(path) === 'brd' && (dir || ['image', 'video'].includes(kindOf(path)))) return 'frame';
  if (dir) return 'folder';
  const kind = kindOf(path);
  return kind === 'audio' ? 'sound' : kind === 'image' || kind === 'video' ? 'picture' : kind === 'text' ? 'note' : 'file';
}
/** Кадры и картинки показываются в тексте, а не просто ссылкой. */
export const isPicture = (kind: LinkKind) => kind === 'frame' || kind === 'picture';

/* Вид кадра в тексте: пишется после `|` словом на любом из двух языков. */

export type FrameView = 'big' | 'mini' | 'hidden';
const VIEW_WORDS: Record<FrameView, string[]> = { big: ['крупно', 'big'], mini: ['мини', 'mini'], hidden: ['значок', 'icon', 'скрыто', 'hidden'] };
export const viewOfExtra = (extra: string | null): FrameView | null =>
  (Object.entries(VIEW_WORDS).find(([, w]) => w.includes((extra ?? '').trim().toLowerCase()))?.[0] as FrameView | undefined) ?? null;
export const viewWord = (view: FrameView, lang: string) => VIEW_WORDS[view][lang === 'ru' ? 0 : 1]!;
/** Подпись ссылки: то, что после `|`, если это не вид кадра, иначе имя цели без расширения. */
export const labelOf = (l: Pick<LinkAt, 'target' | 'extra'>, path: string | null) =>
  (l.extra && !viewOfExtra(l.extra) ? l.extra.trim() : '') || stemOf(path ?? l.target);

/* Где что упомянуто */

interface LinksState { all: Link[] }
export const useLinks = create<LinksState>(() => ({ all: [] }));
let stamp = '';
let timer: ReturnType<typeof setTimeout> | undefined;

/** Перечитывает ссылки, если тексты на диске поменялись. */
export function planLinks(entries: readonly Entry[]) {
  const now = entries.filter((e) => !e.dir && /\.(md|txt|fountain)$/i.test(e.path)).map((e) => `${e.path}:${e.time}`).join('\n');
  if (now === stamp) return;
  stamp = now;
  clearTimeout(timer);
  timer = setTimeout(() => void api.links().then((all) => useLinks.setState({ all }), () => {}), 150);
}
export function forgetLinks() {
  clearTimeout(timer);
  stamp = '';
  useLinks.setState({ all: [] });
}

const mentionCache = new WeakMap<Link[], { entries: readonly Entry[]; map: Map<string, Link[]> }>();
/** Ссылки, разобранные по целям. */
export function mentionMap(all: Link[] = useLinks.getState().all, entries: readonly Entry[] = useApp.getState().entries): Map<string, Link[]> {
  const have = mentionCache.get(all);
  if (have?.entries === entries) return have.map;
  const t = targetsOf(entries);
  const map = new Map<string, Link[]>();
  for (const l of all) {
    const path = t.resolve(l.target);
    if (!path || l.embed) continue;
    const list = map.get(path);
    if (list) list.push(l); else map.set(path, [l]);
  }
  mentionCache.set(all, { entries, map });
  return map;
}
/** Где в текстах упомянут этот путь. Свой собственный текст не считается. */
export function useMentions(path: string, own?: string): Link[] {
  const all = useLinks((s) => s.all);
  const entries = useApp((s) => s.entries);
  return (mentionMap(all, entries).get(path) ?? []).filter((l) => l.file !== own);
}
