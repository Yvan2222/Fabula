import type { Entry, Moved } from './types';

export type Kind = 'text' | 'image' | 'audio' | 'video' | 'model' | 'other';
export type Catalog = 'ref' | 'scr' | 'say' | 'aud' | 'brd' | 'world' | 'graph' | null;

/** Каталоги проекта по порядку. Имена папок одинаковые при любом языке программы: это данные, а не надписи. */
const CATALOGS: [string, Exclude<Catalog, null>][] = [
  ['Референсы', 'ref'], ['Сценарий', 'scr'], ['Реплики', 'say'], ['Аудио', 'aud'], ['Раскадровки', 'brd'], ['Мир', 'world'], ['Схемы', 'graph'],
];
const EXT: Record<Exclude<Kind, 'other'>, string[]> = {
  text: ['md', 'txt', 'json', 'fountain', 'csv', 'srt'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico'],
  audio: ['wav', 'mp3', 'ogg', 'flac', 'm4a', 'aac', 'opus'],
  video: ['mp4', 'webm', 'mov', 'mkv', 'm4v', 'avi'],
  model: ['obj', 'mtl', 'glb', 'gltf', 'fbx', 'bbmodel', 'blend'],
};

export const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const extOf = (p: string) => /[^.]\.([^.]+)$/.exec(nameOf(p))?.[1]?.toLowerCase() ?? '';
export const stemOf = (p: string) => (extOf(p) ? nameOf(p).slice(0, -extOf(p).length - 1) : nameOf(p));
export const isInside = (p: string, dir: string) => dir === '' || p === dir || p.startsWith(dir + '/');
export const kindOf = (p: string): Kind => (Object.entries(EXT).find(([, list]) => list.includes(extOf(p)))?.[0] as Kind | undefined) ?? 'other';
export const catalogOf = (p: string): Catalog => {
  const top = p.split('/')[0]!.toLowerCase();
  return CATALOGS.find(([n]) => n.toLowerCase() === top)?.[1] ?? null;
};

const order = new Intl.Collator(['ru', 'en'], { numeric: true, sensitivity: 'base' });
const rank = (e: Entry) => {
  const i = e.dir && !e.path.includes('/') ? CATALOGS.findIndex(([n]) => n.toLowerCase() === e.path.toLowerCase()) : -1;
  return i < 0 ? CATALOGS.length : i;
};
const compare = (a: Entry, b: Entry) =>
  Number(b.dir) - Number(a.dir) || rank(a) - rank(b) || order.compare(nameOf(a.path), nameOf(b.path)) || (a.path < b.path ? -1 : 1);

export type Tree = Map<string, Entry[]>;
/** `rank` ставит ноды схемы по их номерам, а не по алфавиту. */
export function build(entries: Entry[], rank?: ReadonlyMap<string, number>): Tree {
  const out: Tree = new Map([['', []]]);
  for (const e of entries) if (e.dir) out.set(e.path, []);
  for (const e of entries) out.get(dirOf(e.path))?.push(e);
  const at = (e: Entry) => rank?.get(e.path) ?? -1;
  for (const list of out.values()) list.sort((a, b) => Number(b.dir) - Number(a.dir) || at(a) - at(b) || compare(a, b));
  return out;
}

export interface Row { entry: Entry; depth: number; count: number }
export function rows(tree: Tree, open: ReadonlySet<string>): Row[] {
  const out: Row[] = [];
  const walk = (dir: string, depth: number) => {
    for (const entry of tree.get(dir) ?? []) {
      out.push({ entry, depth, count: entry.dir ? (tree.get(entry.path)?.length ?? 0) : 0 });
      if (entry.dir && open.has(entry.path)) walk(entry.path, depth + 1);
    }
  };
  walk('', 0);
  return out;
}

/** Новый путь после переноса самой записи или папки, в которой она лежит. */
export function follow(path: string, moved: Moved[]): string {
  for (const m of moved) if (isInside(path, m.from)) return m.to + path.slice(m.from.length);
  return path;
}

/** Без вложенных: если выбрана папка, файлы внутри неё отдельно не нужны. */
export const topmost = (paths: string[]) => paths.filter((p) => !paths.some((q) => q !== p && isInside(p, q)));

/** Куда положить брошенный файл, если его бросили не на папку. */
export function homeFor(path: string, tree: Tree): string {
  const want: Record<Kind, string> = { text: 'Сценарий', image: 'Референсы', video: 'Раскадровки', audio: 'Аудио', model: 'Мир', other: '' };
  const name = want[kindOf(path.replaceAll('\\', '/'))];
  return (tree.get('') ?? []).find((e) => e.dir && e.path.toLowerCase() === name.toLowerCase())?.path ?? '';
}

/** Все каталоги на месте? Если нет, программа предложит их создать. */
export const hasCatalogs = (tree: Tree) => CATALOGS.every(([n]) => [...tree.keys()].some((k) => k.toLowerCase() === n.toLowerCase()));

/** Быстрый поиск: каждое слово запроса должно быть в пути. Выше те, у кого совпало имя. */
export function match(entries: Entry[], query: string, limit = 40, called: (path: string) => string = (p) => p): Entry[] {
  const fold = (s: string) => s.toLowerCase().replaceAll('ё', 'е');
  const words = fold(query).split(/\s+/).filter(Boolean);
  const out: [number, Entry][] = [];
  for (const e of entries) {
    if (e.dir) continue;
    const path = fold(called(e.path)), name = fold(nameOf(called(e.path)));
    if (!words.every((w) => path.includes(w))) continue;
    const first = words[0] ?? '';
    const at = name.indexOf(first);
    out.push([(at === 0 ? 0 : at > 0 && /[\s_.,-]/.test(name[at - 1]!) ? 1 : at > 0 ? 2 : 3) + (words.every((w) => name.includes(w)) ? 0 : 4), e]);
  }
  return out.sort((a, b) => a[0] - b[0] || order.compare(nameOf(a[1].path), nameOf(b[1].path))).slice(0, limit).map(([, e]) => e);
}

export function size(n: number, code: string): string {
  const unit = n < 1024 ? 0 : n < 1048576 ? 1 : n < 1073741824 ? 2 : 3;
  const v = n / 1024 ** unit;
  return new Intl.NumberFormat(code, { style: 'unit', unit: ['byte', 'kilobyte', 'megabyte', 'gigabyte'][unit]!, maximumFractionDigits: unit && v < 10 ? 1 : 0 }).format(v);
}
