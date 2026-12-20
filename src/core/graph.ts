import { NO_PINS, type Pins } from './pins';
import { nameOf } from './tree';

/** Логика схемы без экрана: номера, места, линии, раскладка. */

export type Point = [number, number];
export interface Layout { order: string[]; at: Record<string, Point>; links: [string, string][]; [more: string]: unknown }
export interface GNode { id: string; path: string; parent: string | null; name: string; note: string; brief: string; pins: Pins }
export interface Scheme { path: string; layout: Layout; nodes: GNode[] }
export interface Item extends GNode { x: number; y: number; w: number; h: number; main: boolean; num: string; depth: number; kids: string[] }
export interface Model { items: Map<string, Item>; mains: string[]; links: [string, string][] }
export type Shape = 'smooth' | 'straight' | 'angle';

export const CATALOG = ':schemes';
export const MAP = 'схема.json';
export const NODE = 'нода.json';
export const SCRIPT = 'сценарий.md';
export const GRID = 22;
/** Ушко с номером сверху входит в высоту. */
export const TAB = 20;
const MAIN = [200, 126] as const;
const TWIG = [170, 98] as const;
const STEP = 290;
const DROP = 220;
const LEVEL = 154;
/** Промежуток между рядами раскладки: по нему линия переходит на новый ряд. */
const ROW = 110;

export const seriesOf = (path: string) => path.split('/').slice(1, -1).join('/');
export const schemeName = (path: string) => nameOf(path);

/** Нода-заготовка для поля: её ещё нет на диске. */
export const ghostNode = (at: Point, parent: string | null): Item => {
  const [w, h] = parent ? TWIG : MAIN;
  return { id: '', path: '', parent, name: '', note: '', brief: '', pins: NO_PINS, num: '', depth: parent ? 1 : 0, kids: [], main: !parent, x: at[0], y: at[1], w, h };
};

/** Собирает схему: порядок, номера и места. Нода без места получает его рядом со своими. */
export function model(s: Scheme): Model {
  const items = new Map<string, Item>();
  const rank = new Map(s.layout.order.map((id, i) => [id, i]));
  const kids = new Map<string | null, GNode[]>();
  for (const n of s.nodes) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n]);
  const byOrder = (a: GNode, b: GNode) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || a.name.localeCompare(b.name, 'ru', { numeric: true }) || (a.id < b.id ? -1 : 1);
  for (const list of kids.values()) list.sort(byOrder);
  const out: Model = { items, mains: (kids.get(null) ?? []).map((n) => n.id), links: [] };
  const lost: Item[] = [];
  const walk = (parent: string | null, prefix: string, depth: number) => {
    (kids.get(parent) ?? []).forEach((n, i) => {
      const [w, h] = depth ? TWIG : MAIN;
      const at = s.layout.at[n.id];
      const item: Item = { ...n, w, h, x: at?.[0] ?? NaN, y: at?.[1] ?? NaN, main: !depth, num: `${prefix}${i + 1}`, depth, kids: (kids.get(n.id) ?? []).map((k) => k.id) };
      items.set(n.id, item);
      if (!at || !at.every(Number.isFinite)) lost.push(item);
      walk(n.id, `${item.num}.`, depth + 1);
    });
  };
  walk(null, '', 0);
  for (const n of lost) [n.x, n.y] = n.main ? spotMain(out, out.mains[out.mains.indexOf(n.id) - 1] ?? null) : spotTwig(out, n.parent!);
  out.links = s.layout.links.filter(([a, b]) => a !== b && items.has(a) && items.has(b));
  return out;
}

/** Записывает места и порядок тех нод, которых в схеме ещё не было. `null`, если дописывать нечего. */
export function settle(s: Scheme): Layout | null {
  const m = model(s);
  const known = new Set(s.layout.order);
  const fresh = [...m.items.values()].filter((n) => !known.has(n.id) || !s.layout.at[n.id]?.every(Number.isFinite));
  if (!fresh.length) return null;
  const at = { ...s.layout.at };
  for (const n of fresh) at[n.id] = [n.x, n.y];
  return { ...s.layout, order: [...s.layout.order, ...fresh.filter((n) => !known.has(n.id)).map((n) => n.id)], at };
}

const placed = (n: { x: number }) => Number.isFinite(n.x);
export const rootOf = (m: Model, id: string): string => {
  let n = m.items.get(id)!;
  while (n.parent) n = m.items.get(n.parent)!;
  return n.id;
};
export function family(m: Model, id: string): string[] {
  const n = m.items.get(id);
  return n ? [id, ...n.kids.flatMap((k) => family(m, k))] : [];
}
export const inside = (m: Model, id: string, top: string) => family(m, top).includes(id);
/** Только верхние: если выбраны момент и его ветка, удалять и переносить нужно один момент. */
export const tops = (m: Model, ids: string[]) => ids.filter((id) => m.items.has(id) && !ids.some((o) => o !== id && inside(m, id, o)));

export interface Box { x: number; y: number; w: number; h: number }
export const overlap = (a: Box, b: Box, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Место нового главного момента: справа от `after` или в начале. */
export function spotMain(m: Model, after: string | null): Point {
  const last = after ? m.items.get(after) : undefined;
  if (last && placed(last)) return [last.x + STEP, last.y];
  const first = m.mains.map((id) => m.items.get(id)!).find(placed);
  return first ? [first.x - STEP, first.y] : [0, 0];
}

/** Место нового ответвления: ближайшее свободное под нодой, потом над ней. */
export function spotTwig(m: Model, parent: string, skip: ReadonlySet<string> = new Set()): Point {
  const p = m.items.get(parent)!;
  const root = m.items.get(rootOf(m, parent))!;
  const [w, h] = TWIG;
  const busy = [...m.items.values()].filter((n) => placed(n) && !skip.has(n.id));
  // Ветка ветки продолжает её сторону: если та сверху, растём вверх.
  const up = !p.main && p.y < root.y;
  const down = (row: number) => p.y + p.h + (p.main ? DROP - MAIN[1] : LEVEL - h) + row * (h + 30);
  const above = (row: number) => p.y - h - (p.main ? DROP - MAIN[1] : LEVEL - h) - row * (h + 30);
  const cx = p.x + p.w / 2 - w / 2;
  for (let row = 0; row < 12; row++) {
    for (const y of up ? [above(row)] : p.main ? [down(row), above(row)] : [down(row)]) {
      for (const k of [0, 1, -1, 2, -2]) {
        const spot = { x: cx + k * (w + 20), y, w, h };
        if (!busy.some((b) => overlap(spot, b, 12))) return [spot.x, spot.y];
      }
    }
  }
  return [cx, down(12)];
}

/** Раздвигает линию: всё, что правее нового места, сдвигается, если ему тесно. */
export function makeRoom(m: Model, after: string | null, spot: Point, skip: ReadonlySet<string> = new Set()): Record<string, Point> {
  const i = after ? m.mains.indexOf(after) : -1;
  const next = m.mains.slice(i + 1).filter((id) => !skip.has(id)).map((id) => m.items.get(id)!);
  const out: Record<string, Point> = {};
  const near = next[0];
  // Линию могли разложить по-своему: двигаем, только если следующий момент действительно мешает.
  if (!near || !overlap({ x: spot[0], y: spot[1], w: MAIN[0], h: MAIN[1] }, near, 50)) return out;
  const dx = spot[0] + STEP - near.x;
  for (const [k, main] of next.entries()) {
    if (k && main.x < next[k - 1]!.x) break; // дальше уже следующий ряд
    for (const id of family(m, main.id)) { const n = m.items.get(id)!; out[id] = [n.x + dx, n.y]; }
  }
  return out;
}

/** Ровная раскладка: главные моменты в ряд, под каждым его ветви. Длинная линия переносится на новый ряд, чтобы схема помещалась в поле `room`. */
export function arrange(m: Model, room: { w: number; h: number } = { w: 1600, h: 900 }): Record<string, Point> {
  const out: Record<string, Point> = {};
  const gap = 20;
  const width = (id: string): number => {
    const n = m.items.get(id)!;
    const inner = n.kids.reduce((sum, k) => sum + width(k) + gap, -gap);
    return Math.max(n.w, inner);
  };
  const height = (id: string): number => {
    const n = m.items.get(id)!;
    return Math.max(n.h, ...n.kids.map((k) => (n.main ? DROP : LEVEL) + height(k)));
  };
  const put = (id: string, left: number, y: number) => {
    const n = m.items.get(id)!, all = width(id);
    out[id] = [Math.round(left + (all - n.w) / 2), y];
    const inner = n.kids.reduce((sum, k) => sum + width(k) + gap, -gap);
    let x = left + (all - inner) / 2;
    for (const k of n.kids) { put(k, x, y + (n.main ? DROP : LEVEL)); x += width(k) + gap; }
  };
  const size = m.mains.map((id) => ({ id, w: width(id), h: height(id) }));
  const between = STEP - MAIN[0];
  const split = (limit: number) => {
    const rows: { ids: typeof size; w: number; h: number }[] = [];
    for (const one of size) {
      const row = rows.at(-1);
      if (row && row.w + between + one.w <= limit) { row.ids.push(one); row.w += between + one.w; row.h = Math.max(row.h, one.h); }
      else rows.push({ ids: [one], w: one.w, h: one.h });
    }
    const w = Math.max(...rows.map((r) => r.w)), h = rows.reduce((sum, r) => sum + r.h + ROW, -ROW);
    return { rows, z: Math.min(1, (room.w - 120) / w, (room.h - 170) / h) };
  };
  if (!size.length) return out;
  const total = size.reduce((sum, one) => sum + one.w + between, -between);
  let best = split(Infinity);
  // Новый ряд заводим, только если от него схема заметно крупнее.
  for (let n = 2; n <= size.length; n++) { const next = split(Math.max(...size.map((one) => one.w), (total / n) * 1.08)); if (next.z > best.z * 1.15) best = next; }
  const start = m.items.get(m.mains[0]!)!;
  let y = start.y;
  for (const row of best.rows) {
    let x = start.x;
    for (const one of row.ids) { put(one.id, x, y); x += one.w + between; }
    y += row.h + ROW;
  }
  return out;
}

/** `order` с нодой на новом месте среди главных. `after: null` ставит её первой. */
export function reorder(m: Model, order: string[], id: string, after: string | null): string[] {
  const rest = order.filter((x) => x !== id);
  if (after) return rest.includes(after) ? rest.toSpliced(rest.indexOf(after) + 1, 0, id) : [...rest, id];
  const first = m.mains.find((x) => x !== id);
  return first && rest.includes(first) ? rest.toSpliced(rest.indexOf(first), 0, id) : [id, ...rest];
}

/* Линии */

type Side = 'r' | 'l' | 'd' | 'u';
export interface Edge { kind: 'main' | 'twig' | 'link'; a: string; b: string; d: string; head: string; mid: Point; points: Point[] }

function ports(a: Item, b: Item): { p: number[]; side: Side } {
  const mid = (n: Item) => n.y + TAB + (n.h - TAB) / 2;
  const top = (n: Item) => (n.main ? n.y : n.y + TAB);
  const child = b.parent === a.id;
  if (!child && b.x - a.x - a.w >= 20) {
    const x1 = a.x + a.w, y1 = mid(a), x2 = b.x, y2 = mid(b), k = Math.max(20, (x2 - x1) / 2);
    return { p: [x1, y1, x1 + k, y1, x2 - k, y2, x2, y2], side: 'r' };
  }
  if (b.y >= a.y + a.h) {
    const x1 = a.x + a.w / 2, y1 = a.y + a.h, x2 = b.x + b.w / 2, y2 = top(b), k = (y2 - y1) / 2;
    return { p: [x1, y1, x1, y1 + k, x2, y2 - k, x2, y2], side: 'd' };
  }
  if (b.y + b.h <= a.y) {
    const x1 = a.x + a.w / 2, y1 = top(a), x2 = b.x + b.w / 2, y2 = b.y + b.h, k = (y1 - y2) / 2;
    return { p: [x1, y1, x1, y1 - k, x2, y2 + k, x2, y2], side: 'u' };
  }
  const right = b.x > a.x;
  const x1 = right ? a.x + a.w : a.x, y1 = mid(a), x2 = right ? b.x : b.x + b.w, y2 = mid(b), k = (x2 - x1) / 2;
  return { p: [x1, y1, x1 + k, y1, x2 - k, y2, x2, y2], side: right ? 'r' : 'l' };
}

function path(p: number[], side: Side, shape: Shape): { d: string; points: Point[] } {
  const [x1, y1, cx1, cy1, cx2, cy2, x2, y2] = p as [number, number, number, number, number, number, number, number];
  if (shape === 'straight') return { d: `M${x1} ${y1}L${x2} ${y2}`, points: [[x1, y1], [x2, y2]] };
  if (shape === 'angle') {
    const flat = side === 'r' || side === 'l';
    const pts: Point[] = flat ? [[x1, y1], [(x1 + x2) / 2, y1], [(x1 + x2) / 2, y2], [x2, y2]] : [[x1, y1], [x1, (y1 + y2) / 2], [x2, (y1 + y2) / 2], [x2, y2]];
    return { d: 'M' + pts.map((q) => q.join(' ')).join('L'), points: pts };
  }
  const points = Array.from({ length: 17 }, (_, i): Point => {
    const t = i / 16, u = 1 - t;
    const f = (a: number, b: number, c: number, d: number) => u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
    return [f(x1, cx1, cx2, x2), f(y1, cy1, cy2, y2)];
  });
  return { d: `M${x1} ${y1}C${cx1} ${cy1} ${cx2} ${cy2} ${x2} ${y2}`, points };
}

const tip = (x: number, y: number, side: Side) =>
  ({ r: `M${x - 10} ${y - 7}L${x - 2} ${y}L${x - 10} ${y + 7}`, l: `M${x + 10} ${y - 7}L${x + 2} ${y}L${x + 10} ${y + 7}`, d: `M${x - 7} ${y - 10}L${x} ${y - 2}L${x + 7} ${y - 10}`, u: `M${x - 7} ${y + 10}L${x} ${y + 2}L${x + 7} ${y + 10}` })[side];

export function edge(kind: Edge['kind'], a: Item, b: Item, shape: Shape): Edge {
  const { p, side } = ports(a, b);
  const { d, points } = path(p, side, shape);
  const half = points.length / 2;
  const [l, r] = [points[Math.ceil(half) - 1]!, points[Math.floor(half)]!];
  return { kind, a: a.id, b: b.id, d, head: kind === 'twig' ? '' : tip(p[6]!, p[7]!, side), mid: [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2], points };
}

/** Линия между соседними главными моментами. Если следующий стоит ниже и левее, она обходит ряд справа и приходит к нему слева. */
export function mainEdge(m: Model, from: string, to: string, shape: Shape): Edge {
  const a = m.items.get(from)!, b = m.items.get(to)!;
  const lane = b.y - 42;
  if (b.x + b.w >= a.x || lane <= a.y + a.h) return edge('main', a, b, shape);
  const mid = (n: Item) => n.y + TAB + (n.h - TAB) / 2;
  const right = Math.max(...family(m, from).map((id) => m.items.get(id)!).filter((n) => n.y < lane).map((n) => n.x + n.w)) + 30;
  const left = b.x - 44;
  const points: Point[] = [[a.x + a.w, mid(a)], [right, mid(a)], [right, lane], [left, lane], [left, mid(b)], [b.x, mid(b)]];
  const r = shape === 'smooth' ? 22 : 0;
  const d = points.slice(1, -1).reduce((text, [x, y], i) => {
    if (!r) return `${text}L${x} ${y}`;
    const near = ([px, py]: Point): Point => { const len = Math.hypot(px - x, py - y) || 1, k = Math.min(r, len / 2) / len; return [x + (px - x) * k, y + (py - y) * k]; };
    return `${text}L${near(points[i]!).join(' ')}Q${x} ${y} ${near(points[i + 2]!).join(' ')}`;
  }, `M${points[0]!.join(' ')}`) + `L${points[5]!.join(' ')}`;
  return { kind: 'main', a: from, b: to, d, head: tip(b.x, mid(b), 'r'), mid: [(right + left) / 2, lane], points };
}

export function edges(m: Model, shape: Shape, only = false): Edge[] {
  const at = (id: string) => m.items.get(id)!;
  const out: Edge[] = [];
  if (!only) {
    for (const n of m.items.values()) if (n.parent) out.push(edge('twig', at(n.parent), n, shape));
    for (const [a, b] of m.links) out.push(edge('link', at(a), at(b), shape));
  }
  m.mains.slice(1).forEach((id, i) => out.push(mainEdge(m, m.mains[i]!, id, shape)));
  return out;
}

const toSegment = ([px, py]: Point, [ax, ay]: Point, [bx, by]: Point) => {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
};
export const distance = (p: Point, e: Edge) => Math.min(...e.points.slice(1).map((q, i) => toSegment(p, e.points[i]!, q)));

/** Что случится, если отпустить ноду здесь: станет ветвью другой ноды или встанет в главную линию. */
export type Target = { kind: 'into'; id: string } | { kind: 'line'; after: string; before: string } | null;
export function targetAt(m: Model, dragged: string, p: Point, shape: Shape, only: boolean): Target {
  const me = m.items.get(dragged)!;
  const mine = new Set(family(m, dragged));
  for (const n of m.items.values()) {
    if (mine.has(n.id) || (only && !n.main)) continue;
    if (p[0] >= n.x && p[0] <= n.x + n.w && p[1] >= n.y && p[1] <= n.y + n.h) return n.id === me.parent ? null : { kind: 'into', id: n.id };
  }
  const line = m.mains.filter((id) => id !== dragged);
  const i = m.mains.indexOf(dragged);
  for (let k = 1; k < line.length; k++) {
    const [after, before] = [line[k - 1]!, line[k]!];
    if (i > 0 && m.mains[i - 1] === after) continue; // здесь она и стояла
    if (distance(p, mainEdge(m, after, before, shape)) < 26) return { kind: 'line', after, before };
  }
  return null;
}

export function bounds(items: Iterable<Box>): Box | null {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const n of items) { x1 = Math.min(x1, n.x); y1 = Math.min(y1, n.y); x2 = Math.max(x2, n.x + n.w); y2 = Math.max(y2, n.y + n.h); }
  return x1 < x2 ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : null;
}

export interface View { x: number; y: number; z: number }
export const ZOOM = [0.05, 2.5] as const;
export const clampZoom = (z: number) => Math.min(ZOOM[1], Math.max(ZOOM[0], z));
export function fit(box: Box | null, w: number, h: number): View {
  if (!box) return { x: w / 2 - MAIN[0] / 2, y: h / 2 - MAIN[1] / 2, z: 1 };
  const z = clampZoom(Math.min(1, (w - 120) / box.w, (h - 170) / box.h));
  return { x: w / 2 - (box.x + box.w / 2) * z, y: h / 2 - 15 - (box.y + box.h / 2) * z, z };
}
