import { catalogOf, dirOf, kindOf, nameOf, type Tree } from './tree';
import type { Entry, Moved } from './types';

/** Закрепления ноды и карточки. Материал лежит в своём каталоге один раз, здесь хранится только путь к нему. */
export interface Board { path: string; fps?: number | null }
export interface Pins { refs: string[]; boards: Board[]; lines: string[]; sounds: string[]; cards: string[]; peek: boolean }
export type Slot = 'refs' | 'boards' | 'lines' | 'sounds' | 'cards';
export const SLOTS: Slot[] = ['refs', 'boards', 'lines', 'sounds', 'cards'];

export const NO_PINS: Pins = { refs: [], boards: [], lines: [], sounds: [], cards: [], peek: true };
/** Каталог, в который ложится файл, закреплённый в этот раздел. */
export const HOME: Record<Slot, string> = { refs: 'Референсы', boards: 'Раскадровки', lines: 'Реплики', sounds: 'Аудио', cards: 'Мир' };
export const FPS = [1, 2, 4, 6, 8, 12, 24, 30] as const;
export const USUAL_FPS = 12;

const isPicture = (p: string) => kindOf(p) === 'image';
/** Папка карточки: её выдаёт описание или запись рядом. */
export const CARD = 'карточка.json', CARD_TEXT = 'карточка.md';
const isCardDir = (files: string[]) => files.some((f) => [CARD, CARD_TEXT].includes(nameOf(f)));
/** Папка с рисунками — это раскадровка по кадрам. */
export const isFrames = (files: string[]) => files.some(isPicture);

/** Может ли файл лежать в разделе. `files` есть только у папки. */
export function accepts(slot: Slot, path: string, files?: string[]): boolean {
  if (files && (slot === 'cards' || isCardDir(files))) return slot === 'cards' && isCardDir(files) && catalogOf(path) === 'world';
  if (files) return slot === 'boards' ? isFrames(files) : slot === 'sounds' && !isFrames(files) && files.some((f) => kindOf(f) === 'audio');
  const kind = kindOf(path);
  switch (slot) {
    case 'refs': case 'boards': return kind === 'image' || kind === 'video';
    case 'sounds': return kind === 'audio';
    case 'lines': return kind === 'text' && catalogOf(path) === 'say';
    case 'cards': return false;
  }
}

/** Раздел, в который файл просится сам: по каталогу, где он лежит, а если он чужой — по виду. */
export function slotFor(path: string, files?: string[]): Slot | null {
  const home = { ref: 'refs', brd: 'boards', aud: 'sounds', say: 'lines', world: 'cards' }[catalogOf(path) as string] as Slot | undefined;
  if (home && accepts(home, path, files)) return home;
  if (files) return isCardDir(files) ? null : accepts('boards', path, files) ? 'boards' : accepts('sounds', path, files) ? 'sounds' : null;
  const kind = kindOf(path);
  return kind === 'image' ? 'refs' : kind === 'video' ? 'boards' : kind === 'audio' ? 'sounds' : null;
}

/* Поиск файлов */

export interface Index { at: Map<string, Entry>; named: Map<string, string[]> }
const indexes = new WeakMap<Entry[], Index>();
export function indexOf(entries: Entry[]): Index {
  const have = indexes.get(entries);
  if (have) return have;
  const out: Index = { at: new Map(), named: new Map() };
  for (const e of entries) {
    out.at.set(e.path, e);
    const name = nameOf(e.path).toLowerCase();
    const list = out.named.get(name);
    if (list) list.push(e.path);
    else out.named.set(name, [e.path]);
  }
  indexes.set(entries, out);
  return out;
}

/** Где файл сейчас. Если его перенесли в Проводнике, ищем единственный файл с тем же именем. */
export function locate(path: string, { at, named }: Index): string | null {
  if (at.has(path)) return path;
  const same = named.get(nameOf(path).toLowerCase()) ?? [];
  return same.length === 1 && !same[0]!.startsWith('Схемы/') ? same[0]! : null;
}

/** `pin` — как записано в ноде, `path` — где файл нашёлся. `own`: лежит прямо в папке ноды и закреплять его не нужно. */
export interface Item { pin: string; path: string; missing: boolean; own: boolean; fps?: number | null }
export interface Shelf { refs: Item[]; boards: Item[]; sounds: Item[] }

/** Всё, что показывает нода или карточка, кроме реплик. `isNode` отличает папку с кадрами от ответвления, `skip` — имена, которые показывать не нужно. */
export function shelf(node: { path: string; pins: Pins }, entries: Entry[], tree: Tree, isNode: (path: string) => boolean, skip?: ReadonlySet<string>): Shelf {
  const index = indexOf(entries);
  const item = (pin: string, fps?: number | null): Item => { const path = locate(pin, index); return { pin, path: path ?? pin, missing: !path, own: false, fps }; };
  const { pins } = node;
  const out: Shelf = { refs: pins.refs.map((p) => item(p)), boards: pins.boards.map((b) => item(b.path, b.fps)), sounds: pins.sounds.map((p) => item(p)) };
  const used = new Set([...out.refs, ...out.boards, ...out.sounds].map((x) => x.path));
  for (const e of tree.get(node.path) ?? []) {
    if (used.has(e.path) || (e.dir && isNode(e.path))) continue;
    const slot = slotFor(e.path, e.dir ? framesIn(e.path, tree) : undefined);
    if (slot && slot !== 'lines' && slot !== 'cards' && !(e.dir && slot === 'sounds') && !skip?.has(nameOf(e.path))) out[slot].push({ pin: e.path, path: e.path, missing: false, own: true });
  }
  return out;
}

/** Кадры раскадровки: картинки папки по порядку номеров. */
export const framesIn = (dir: string, tree: Tree): string[] => (tree.get(dir) ?? []).filter((e) => !e.dir && isPicture(e.path)).map((e) => e.path);

/* Правка закреплений */

const pathsOf = (pins: Pins, slot: Slot): string[] => (slot === 'boards' ? pins.boards.map((b) => b.path) : pins[slot]);

/** Добавляет в конец раздела. Что уже закреплено в нём, второй раз не появляется. `null`, если добавлять нечего. */
export function withPins(pins: Pins, slot: Slot, paths: string[]): Pins | null {
  const have = new Set(pathsOf(pins, slot));
  const fresh = [...new Set(paths)].filter((p) => !have.has(p));
  if (!fresh.length) return null;
  return slot === 'boards' ? { ...pins, boards: [...pins.boards, ...fresh.map((path) => ({ path }))] } : { ...pins, [slot]: [...pins[slot], ...fresh] };
}
export function withoutPin(pins: Pins, slot: Slot, pin: string): Pins | null {
  if (!pathsOf(pins, slot).includes(pin)) return null;
  return slot === 'boards' ? { ...pins, boards: pins.boards.filter((b) => b.path !== pin) } : { ...pins, [slot]: pins[slot].filter((p) => p !== pin) };
}
/** Ставит закрепление на место другого. */
export function reordered(pins: Pins, slot: Slot, from: number, to: number): Pins | null {
  const list: unknown[] = [...pins[slot]];
  if (from === to || !(from in list) || to < 0 || to >= list.length) return null;
  list.splice(to, 0, ...list.splice(from, 1));
  return { ...pins, [slot]: list };
}

/** Файлы переехали: прошлые шаги отмены тоже должны знать новые пути. */
export function followPins(pins: Pins, moved: Moved[]): Pins {
  const go = (p: string) => {
    for (const { from, to } of moved) if (p === from || p.startsWith(`${from}/`) || p.startsWith(`${from}#^`)) return to + p.slice(from.length);
    return p;
  };
  return { ...pins, refs: pins.refs.map(go), boards: pins.boards.map((b) => ({ ...b, path: go(b.path) })), lines: pins.lines.map(go), sounds: pins.sounds.map(go), cards: pins.cards.map(go) };
}

/** Раздел звука по папке: «Эффекты», «Музыка», «Озвучка». */
export const soundKind = (path: string) => { const dir = dirOf(path); return dir.includes('/') && dir.startsWith('Аудио/') ? dir.split('/')[1]! : nameOf(dir); };
