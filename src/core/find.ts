import { framesIn } from './pins';
import { useSchemes } from './schemes';
import { useApp } from './store';
import { catalogOf, dirOf, kindOf, nameOf, type Tree } from './tree';
import type { Entry } from './types';
import { sectionOf, useWorld, type Card } from './world';
import type { Scheme } from './graph';
import type { LinkKind } from './links';

/*
 * Общий поиск по тому, на что можно сослаться: ноды всех схем, карточки, звуки, кадры и картинки.
 * Им пользуются меню `@` и `/` в тексте и палитра поиска.
 */

export type Group = 'nodes' | 'cards' | 'voice' | 'music' | 'fx' | 'notes' | 'frames' | 'pictures';
/** Все группы по порядку: так они стоят и на круге вставки. */
export const GROUPS: Group[] = ['nodes', 'cards', 'voice', 'music', 'fx', 'notes', 'frames', 'pictures'];
export const SOUND_GROUPS: Group[] = ['voice', 'music', 'fx', 'notes'];
/** Папка аудиозаметок: туда пишет запись с микрофона. */
export const NOTES_DIR = 'Аудио/Заметки';

/** Звук по папке в «Аудио»: озвучка, музыка, аудиозаметки; всё прочее — эффекты. */
export function soundGroup(path: string): Group {
  const parts = path.split('/');
  const sub = parts[0] === 'Аудио' && parts.length > 2 ? parts[1]!.toLowerCase() : '';
  return sub === 'озвучка' ? 'voice' : sub === 'музыка' ? 'music' : sub === 'заметки' ? 'notes' : 'fx';
}
export interface Found { path: string; kind: LinkKind; group: Group; name: string; detail: string; time: number; order: string }

export const fold = (s: string) => s.toLowerCase().replaceAll('ё', 'е');
const SPLIT = /[\s_.,()«»"'-]/;

/** Насколько хорошо подходит: 0 — имя начинается с запроса, дальше хуже, `null` — не подходит. */
export function score(name: string, detail: string, query: string): number | null {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  const n = fold(name), all = `${n} ${fold(detail)}`;
  if (!words.every((w) => all.includes(w))) return null;
  const at = n.indexOf(words[0]!);
  return (at === 0 ? 0 : at > 0 && SPLIT.test(n[at - 1]!) ? 1 : at > 0 ? 2 : 3) + (words.every((w) => n.includes(w)) ? 0 : 4);
}

/** Номер ноды «2.10» встаёт после «2.9». */
const pad = (num: string) => num.split('.').map((p) => p.padStart(4, '0')).join('.');

function build(schemes: Scheme[], places: ReturnType<typeof useSchemes.getState>['places'], cards: Card[], entries: Entry[], tree: Tree): Found[] {
  const out: Found[] = [];
  for (const s of schemes) {
    const detail = `${nameOf(s.path)} · ${nameOf(dirOf(s.path))}`;
    for (const n of s.nodes) {
      const place = places.get(n.path);
      if (place) out.push({ path: n.path, kind: 'node', group: 'nodes', name: n.name, detail: `${place.num} · ${detail}`, time: 0, order: `${s.path}\u0000${pad(place.num)}` });
    }
  }
  for (const c of cards) out.push({ path: c.path, kind: 'card', group: 'cards', name: c.name, detail: sectionOf(c.path), time: 0, order: c.path });
  const frameDirs = new Set(entries.filter((e) => e.dir && catalogOf(e.path) === 'brd' && framesIn(e.path, tree).length).map((e) => e.path));
  for (const e of entries) {
    if (e.path.split('/').some((p) => p.startsWith('.'))) continue;
    const at = catalogOf(e.path);
    if (e.dir) {
      if (frameDirs.has(e.path)) out.push({ path: e.path, kind: 'frame', group: 'frames', name: nameOf(e.path), detail: dirOf(e.path), time: e.time, order: e.path });
      continue;
    }
    const kind = kindOf(e.path);
    if (kind === 'audio') out.push({ path: e.path, kind: 'sound', group: soundGroup(e.path), name: nameOf(e.path), detail: dirOf(e.path), time: e.time, order: e.path });
    else if (kind !== 'image' && kind !== 'video') continue;
    else if (at === 'brd') { if (!frameDirs.has(dirOf(e.path))) out.push({ path: e.path, kind: 'frame', group: 'frames', name: nameOf(e.path), detail: dirOf(e.path), time: e.time, order: e.path }); }
    // Текстуры моделей в карточках картинками для сценария не считаем.
    else if (!e.path.includes('/Модели/')) out.push({ path: e.path, kind: 'picture', group: 'pictures', name: nameOf(e.path), detail: dirOf(e.path), time: e.time, order: e.path });
  }
  return out;
}

let memo: { key: unknown[]; all: Found[] } | null = null;
/** Всё, на что можно сослаться. Пересчитывается, только когда поменялись схемы, карточки или файлы. */
export function everything(): Found[] {
  const { all: schemes, places } = useSchemes.getState();
  const cards = useWorld.getState().all;
  const { entries, tree } = useApp.getState();
  const key = [schemes, places, cards, entries, tree];
  if (memo && memo.key.every((k, i) => k === key[i])) return memo.all;
  memo = { key, all: build(schemes, places, cards, entries, tree) };
  return memo.all;
}
/** То же для React: перерисовка при смене данных. */
export function useEverything(): Found[] {
  useSchemes((s) => s.all);
  useSchemes((s) => s.places);
  useWorld((s) => s.all);
  useApp((s) => s.entries);
  useApp((s) => s.tree);
  return everything();
}

/**
 * Поиск по группам. Пустой запрос показывает свежее: ноды той же схемы, что и текст, и недавние файлы.
 * `here` — путь текста, из которого ищут.
 */
export function search(all: Found[], query: string, groups: Group[], limit: number, here = ''): { group: Group; items: Found[] }[] {
  const empty = !query.trim();
  const scheme = useSchemes.getState().places.get(dirOf(here))?.scheme ?? '';
  return groups.map((group) => {
    const scored: [number, Found][] = [];
    for (const f of all) {
      if (f.group !== group) continue;
      const s = score(f.name, f.detail, query);
      if (s !== null) scored.push([s, f]);
    }
    scored.sort(([a, x], [b, y]) => {
      if (a !== b) return a - b;
      if (empty && group === 'nodes') return Number(!x.path.startsWith(`${scheme}/`)) - Number(!y.path.startsWith(`${scheme}/`)) || (x.order < y.order ? -1 : x.order > y.order ? 1 : 0);
      if (empty && group !== 'cards') return y.time - x.time;
      return x.name.localeCompare(y.name, 'ru', { numeric: true }) || (x.order < y.order ? -1 : 1);
    });
    return { group, items: scored.slice(0, limit).map(([, f]) => f) };
  }).filter((g) => g.items.length);
}
