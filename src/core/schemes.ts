import { create } from 'zustand';
import { api } from './api';
import { docs } from './docs';
import {
  CATALOG, family, inside, makeRoom, model, reorder, rootOf, SCRIPT, seriesOf, settle, spotMain, spotTwig, schemeName, tops, type Layout, type Model, type Point, type Scheme, type View,
} from './graph';
import { tr } from './i18n';
import { followPins, type Pins } from './pins';
import { applyMoved, closeInside, fail, openFile, rebuildTree, refresh, toast, useApp } from './store';
import { dirOf, isInside, nameOf } from './tree';
import type { Moved } from './types';

/** Новая нода, которой ещё нет на диске: человек пишет её название. */
export interface DraftNode { parent: string | null; after: string | null; at: Point; room: Record<string, Point> }
/** Что известно о папке ноды в дереве, вкладках и поиске. */
export interface Place { name: string; num: string; main: boolean; scheme: string; id: string }
/** Закрепления храним данными, а не функциями: файлы переезжают, и прошлые шаги должны идти за ними. */
interface PinStep { id: string; before: Pins; after: Pins }
interface Step { before: Layout; after: Layout; pins?: PinStep; undo?: () => Promise<unknown>; redo?: () => Promise<unknown> }
interface Stack { done: Step[]; undone: Step[] }

interface State {
  all: Scheme[];
  places: ReadonlyMap<string, Place>;
  sel: string[];
  link: [string, string] | null;
  draft: DraftNode | null;
  edit: string | null;
  only: Record<string, boolean>;
  views: Record<string, View>;
  stacks: Record<string, Stack>;
  /** Просьба показать ноду на экране. */
  look: { id: string; n: number; center: boolean } | null;
  saving: boolean;
}

const EMPTY = { all: [], places: new Map(), sel: [], link: null, draft: null, edit: null, only: {}, views: {}, stacks: {}, look: null, saving: false } satisfies State;
export const useSchemes = create<State>(() => EMPTY);
const get = useSchemes.getState;
const set = useSchemes.setState;

export const forgetSchemes = () => { timers.forEach(clearTimeout); timers.clear(); set(EMPTY); };
export const schemeAt = (path: string | null) => get().all.find((s) => s.path === path);
export const isScheme = (path: string) => !!schemeAt(path);
/** Открытая сейчас схема. */
export const current = () => schemeAt(useApp.getState().active);
/** Нода по папке или по её сценарию. */
export const placeOf = (path: string): Place | undefined => get().places.get(path) ?? (nameOf(path) === SCRIPT ? get().places.get(dirOf(path)) : undefined);

function index(all: Scheme[]): Map<string, Place> {
  const out = new Map<string, Place>();
  for (const s of all) for (const n of model(s).items.values()) out.set(n.path, { name: n.name, num: n.num, main: n.main, scheme: s.path, id: n.id });
  return out;
}
/** Порядок нод для дерева. */
export function ranks(): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of get().all) { let i = 0; for (const n of model(s).items.values()) out.set(n.path, i++); }
  return out;
}

/* Запись раскладки */

const timers = new Map<string, ReturnType<typeof setTimeout>>();
async function write(path: string) {
  clearTimeout(timers.get(path));
  timers.delete(path);
  const s = schemeAt(path);
  if (!s) return;
  try {
    await api.schemeSave(path, s.layout);
  } catch (e) {
    fail(e);
  }
  set({ saving: timers.size > 0 });
}
function plan(path: string) {
  clearTimeout(timers.get(path));
  timers.set(path, setTimeout(() => void write(path), 350));
  set({ saving: true });
}
export async function flushSchemes(inside_ = '') {
  await Promise.all([...timers.keys()].filter((p) => isInside(p, inside_)).map(write));
}

function setLayout(path: string, layout: Layout) {
  const all = get().all.map((s) => (s.path === path ? { ...s, layout } : s));
  set({ all, places: index(all) });
  plan(path);
  rebuildTree();
}

let ticket = 0;
/** Перечитывает схемы с диска. Несохранённую раскладку берём свою. */
export async function loadSchemes(): Promise<void> {
  const mine = ++ticket;
  const got = await api.schemes();
  if (mine !== ticket) return;
  const all = got.map((s) => {
    const kept = timers.has(s.path) ? { ...s, layout: schemeAt(s.path)?.layout ?? s.layout } : s;
    const layout = settle(kept);
    return layout ? { ...kept, layout } : kept;
  });
  const changed = all.filter((s) => { const raw = got.find((g) => g.path === s.path)!; return s.layout !== raw.layout && !timers.has(s.path); });
  const ids = new Set(all.flatMap((s) => s.nodes.map((n) => n.id)));
  set((st) => ({ all, places: index(all), sel: st.sel.filter((id) => ids.has(id)), edit: st.edit && ids.has(st.edit) ? st.edit : null }));
  changed.forEach((s) => plan(s.path));
}

/** Папки со схемами переехали: виды и отмена держатся за путь. */
export function movedSchemes(follow: (p: string) => string) {
  const keys = <T>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [follow(k), v]));
  set((s) => ({ views: keys(s.views), only: keys(s.only), stacks: Object.fromEntries(Object.entries(s.stacks).filter(([k]) => follow(k) === k)) }));
}

/* Действия с отменой: идут строго по очереди */

let queue: Promise<unknown> = Promise.resolve();
function inTurn(path: string, job: (s: Scheme, m: Model) => Promise<void>): Promise<void> {
  const next = queue.then(async () => {
    const s = schemeAt(path);
    if (!s) return;
    try {
      await job(s, model(s));
    } catch (e) {
      fail(e);
      // На диске могло измениться не всё: показываем как есть, прежние шаги отмены уже ненадёжны.
      set((z) => ({ stacks: { ...z.stacks, [path]: { done: [], undone: [] } } }));
      await refresh();
    }
  });
  queue = next.catch(() => {});
  return next;
}
export const settled = () => queue;

function commit(path: string, step: Step) {
  set((s) => ({ stacks: { ...s.stacks, [path]: { done: [...(s.stacks[path]?.done ?? []).slice(-99), step], undone: [] } } }));
  if (step.after !== step.before) setLayout(path, step.after);
}

async function travel(path: string, back: boolean) {
  await inTurn(path, async () => {
    const stack = get().stacks[path];
    const step = (back ? stack?.done : stack?.undone)?.at(-1);
    if (!stack || !step) return;
    await (back ? step.undo : step.redo)?.();
    if (step.pins) await writePins(path, step.pins.id, back ? step.pins.before : step.pins.after);
    set((s) => ({
      draft: null, edit: null,
      stacks: { ...s.stacks, [path]: back ? { done: stack.done.slice(0, -1), undone: [...stack.undone, step] } : { done: [...stack.done, step], undone: stack.undone.slice(0, -1) } },
    }));
    if (step.before !== step.after) setLayout(path, back ? step.before : step.after);
    if (step.undo) await refresh();
  });
}
export const undo = (path: string) => travel(path, true);
export const redo = (path: string) => travel(path, false);

const shift = (m: Model, ids: string[], dx: number, dy: number) => Object.fromEntries(ids.map((id) => { const n = m.items.get(id)!; return [id, [n.x + dx, n.y + dy] as Point]; }));
const withAt = (l: Layout, at: Record<string, Point>): Layout => ({ ...l, at: { ...l.at, ...at } });
const look = (id: string, center = false) => set((s) => ({ look: { id, n: (s.look?.n ?? 0) + 1, center } }));

/** Начинает новую ноду: на поле появляется заготовка с полем для названия. */
export function startNode(path: string, parent: string | null, opts: { after?: string | null; at?: Point } = {}) {
  const s = schemeAt(path);
  if (!s) return;
  const m = model(s);
  const line = m.mains.map((id) => m.items.get(id)!);
  // Если линия идёт слева направо, место в ней подсказывает точка, куда щёлкнули.
  const even = opts.at && line.every((n, i) => !i || n.x > line[i - 1]!.x);
  const guess = even ? (line.findLast((n) => n.x < opts.at![0])?.id ?? null) : (m.mains.at(-1) ?? null);
  const after = parent ? null : opts.after !== undefined ? opts.after : guess;
  const at = opts.at ?? (parent ? spotTwig(m, parent) : spotMain(m, after));
  set((z) => ({ draft: { parent, after, at, room: parent ? {} : makeRoom(m, after, at) }, edit: null, sel: [], link: null, only: parent ? { ...z.only, [path]: false } : z.only }));
}

export function finishDraft(path: string, title: string, note: string): Promise<void> {
  const d = get().draft;
  if (!d) return Promise.resolve();
  return inTurn(path, async (s, m) => {
    const dir = d.parent ? m.items.get(d.parent)?.path : s.path;
    if (!dir) return set({ draft: null });
    let node;
    try {
      node = await api.nodeCreate(dir, title);
    } catch (e) {
      fail(e); // Заготовка остаётся: название можно поправить.
      return;
    }
    if (note.trim()) node = await api.nodeEdit(node.path, title, note);
    const { id } = node;
    const order = d.parent ? [...s.layout.order, id] : reorder(m, s.layout.order, id, d.after);
    const after = withAt({ ...s.layout, order }, { ...d.room, [id]: d.at });
    const swap = trashable(node.path);
    commit(path, { before: s.layout, after, undo: swap.out, redo: swap.back });
    set({ draft: null, sel: [id] });
    await refresh();
    look(id);
  });
}

/** Пара «убрать в корзину» и «вернуть», которая помнит, где сейчас папка. */
function trashable(...start: string[]) {
  let paths = start;
  let ids: string[] = [];
  return {
    out: async () => { for (const p of paths) await docs.flush(p); ids = (await api.trash(paths)).map((x) => x.id); closeInside(paths); },
    back: async () => { paths = await api.trashRestore(ids); },
  };
}

export function removeNodes(path: string, ids: string[]): Promise<void> {
  return inTurn(path, async (s, m) => {
    const list = tops(m, ids);
    if (!list.length) return;
    const swap = trashable(...list.map((id) => m.items.get(id)!.path));
    await swap.out();
    commit(path, { before: s.layout, after: s.layout, undo: swap.back, redo: swap.out });
    set({ sel: [], edit: null });
    await refresh();
    const t = tr();
    toast(list.length === 1 ? t('toast.trashed', { name: m.items.get(list[0]!)!.name }) : t.n('toast.trashedMany', list.length), { action: { name: t('common.undo'), run: () => void undo(path) } });
  });
}

/** Меняет название или подпись. `false`, если не получилось и поле нужно оставить открытым. */
export async function editNode(path: string, id: string, title: string, note: string): Promise<boolean> {
  let ok = false;
  await inTurn(path, async (s, m) => {
    const n = m.items.get(id);
    if (!n) return;
    title = title.trim();
    if (title === n.name && note.trim() === n.note) { ok = true; set({ edit: null }); return; }
    const apply = async (from: string, name: string, text: string, folder?: string) => {
      // Ссылки на ноду в любых текстах ядро перепишет само, поэтому сохраняем все тексты, а не только этот.
      await docs.flush();
      let { path: to } = await api.nodeEdit(from, name, text);
      // При отмене папка должна получить точно прежнее имя, даже «Спор (2)»: на него опираются прошлые шаги.
      if (folder && nameOf(to) !== folder) to = (await api.nodeMove(to, dirOf(to), folder)).to;
      if (to !== from) applyMoved([{ from, to }]);
      return to;
    };
    let now: string;
    try {
      now = await apply(n.path, title, note);
    } catch (e) {
      fail(e);
      return;
    }
    ok = true;
    const run = (name: string, text: string, folder: string) => async () => { now = await apply(now, name, text, folder); };
    commit(path, { before: s.layout, after: s.layout, undo: run(n.name, n.note, nameOf(n.path)), redo: run(title, note, nameOf(now)) });
    set({ edit: null });
    await refresh();
  });
  return ok;
}

/** Пишет закрепления и сразу показывает их, не дожидаясь чтения диска. */
async function writePins(path: string, id: string, pins: Pins) {
  const node = schemeAt(path)?.nodes.find((n) => n.id === id);
  if (!node) return;
  const { pins: got } = await api.nodePins(node.path, pins);
  ticket++;
  set((s) => ({ all: s.all.map((x) => (x.path === path ? { ...x, nodes: x.nodes.map((n) => (n.id === id ? { ...n, pins: got } : n)) } : x)) }));
}
/** Меняет закрепления ноды. `change` возвращает `null`, если менять нечего. */
export async function setPins(path: string, id: string, change: (pins: Pins) => Pins | null): Promise<boolean> {
  let done = false;
  await inTurn(path, async (s) => {
    const before = s.nodes.find((n) => n.id === id)?.pins;
    const after = before && change(before);
    if (!after) return;
    await writePins(path, id, after);
    commit(path, { before: s.layout, after: s.layout, pins: { id, before, after } });
    done = true;
  });
  return done;
}
/** Отмена на странице ноды: только закрепления этой ноды, чтобы схема не менялась, пока её не видно. */
export function stepPins(path: string, id: string, back: boolean) {
  const stack = get().stacks[path];
  const step = (back ? stack?.done : stack?.undone)?.at(-1);
  if (step?.pins?.id === id) void travel(path, back);
}
/** Файлы проекта переехали: ядро уже поправило ссылки на диске, здесь догоняем прошлые шаги. */
export function movedFiles(moved: Moved[]) {
  const go = (x: Step): Step => (x.pins ? { ...x, pins: { ...x.pins, before: followPins(x.pins.before, moved), after: followPins(x.pins.after, moved) } } : x);
  set((s) => ({ stacks: Object.fromEntries(Object.entries(s.stacks).map(([k, v]) => [k, { done: v.done.map(go), undone: v.undone.map(go) }])) }));
}

export function moveNodes(path: string, at: Record<string, Point>): Promise<void> {
  return inTurn(path, async (s) => { if (Object.keys(at).length) commit(path, { before: s.layout, after: withAt(s.layout, at) }); });
}
export function setOrder(path: string, build: (m: Model, l: Layout) => Layout | null): Promise<void> {
  return inTurn(path, async (s, m) => { const after = build(m, s.layout); if (after) commit(path, { before: s.layout, after }); });
}

/** Меняет место ноды на соседний главный момент: раньше или позже. Вместе с ветвями. */
export const swapMain = (path: string, id: string, by: -1 | 1) =>
  setOrder(path, (m, l) => {
    const i = m.mains.indexOf(id), other = m.mains[i + by];
    if (i < 0 || !other) return null;
    const a = m.items.get(id)!, b = m.items.get(other)!;
    const order = by > 0 ? reorder(m, l.order, id, other) : reorder(m, l.order, other, id);
    return withAt({ ...l, order }, { ...shift(m, family(m, id), b.x - a.x, b.y - a.y), ...shift(m, family(m, other), a.x - b.x, a.y - b.y) });
  });

export type Spot = { into: string } | { after: string | null };
/** Подчиняет ноду другой или ставит в главную линию. Папка со всем содержимым переезжает. */
export function rehang(path: string, id: string, to: Spot): Promise<void> {
  return inTurn(path, async (s, m) => {
    const n = m.items.get(id);
    if (!n) return;
    const parent = 'into' in to ? to.into : null;
    if (parent && inside(m, parent, id)) return;
    const mine = family(m, id), skip = new Set(mine);
    const spot = parent ? spotTwig(m, parent, skip) : spotMain(m, 'after' in to ? to.after : null);
    const at = { ...(parent ? {} : makeRoom(m, 'after' in to ? to.after : null, spot, skip)), ...shift(m, mine, spot[0] - n.x, spot[1] - n.y) };
    const order = parent ? [...s.layout.order.filter((x) => x !== id), id] : reorder(m, s.layout.order, id, 'after' in to ? to.after : null);
    const after = withAt({ ...s.layout, order }, at);
    if (n.parent === parent) return commit(path, { before: s.layout, after });
    const dir = parent ? m.items.get(parent)!.path : s.path;
    const [oldDir, oldName] = [dirOf(n.path), nameOf(n.path)];
    const go = async (from: string, where: string, name: string | null): Promise<Moved> => {
      // Ссылки на ноду в любых текстах ядро перепишет само, поэтому сохраняем все тексты, а не только этот.
      await docs.flush();
      const moved = await api.nodeMove(from, where, name);
      applyMoved([moved]);
      return moved;
    };
    let now = (await go(n.path, dir, null)).to;
    const newName = nameOf(now);
    commit(path, { before: s.layout, after, undo: async () => { now = (await go(now, oldDir, oldName)).to; }, redo: async () => { now = (await go(now, dir, newName)).to; } });
    set((z) => ({ sel: [id], only: parent ? { ...z.only, [path]: false } : z.only }));
    await refresh();
    look(id);
  });
}

/** Главный момент становится ветвью соседа, ветвь — главным моментом сразу после своего. */
export function toggleRole(path: string, id: string): Promise<void> {
  const s = schemeAt(path);
  const m = s && model(s);
  const n = m?.items.get(id);
  if (!m || !n) return Promise.resolve();
  if (!n.main) return rehang(path, id, { after: rootOf(m, id) });
  const i = m.mains.indexOf(id);
  const host = m.mains[i - 1] ?? m.mains[i + 1];
  return host ? rehang(path, id, { into: host }) : Promise.resolve();
}

export const addLink = (path: string, a: string, b: string) =>
  setOrder(path, (m, l) => (a === b || !m.items.has(a) || !m.items.has(b) || l.links.some(([x, y]) => x === a && y === b) ? null : { ...l, links: [...l.links, [a, b]] }));
export const dropLink = (path: string, [a, b]: [string, string]) =>
  setOrder(path, (_, l) => { set({ link: null }); return { ...l, links: l.links.filter(([x, y]) => x !== a || y !== b) }; });

/* Схемы целиком */

export async function createScheme(series: string, name: string): Promise<boolean> {
  try {
    const path = await api.schemeCreate(series.trim(), name.trim());
    await refresh();
    openFile(path, { pin: true });
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

export async function copyScheme(path: string) {
  const t = tr();
  const names = new Set(get().all.filter((s) => seriesOf(s.path) === seriesOf(path)).map((s) => schemeName(s.path).toLowerCase()));
  const base = t('scheme.copyName', { name: schemeName(path) });
  let name = base;
  for (let i = 2; names.has(name.toLowerCase()); i++) name = `${base} ${i}`;
  try {
    await settled();
    await flushSchemes(path);
    for (const s of schemeAt(path)?.nodes ?? []) await docs.flush(s.path);
    const to = await api.schemeCopy(path, name);
    set((s) => ({ views: s.views[path] ? { ...s.views, [to]: s.views[path] } : s.views }));
    await refresh();
    openFile(to, { pin: true });
  } catch (e) {
    fail(e);
  }
}

/** Нода, с которой человек сейчас работает: открытая папка или единственная выбранная на схеме. */
export function nodeNow(): { place: Place; path: string } | null {
  const { active } = useApp.getState();
  const open = active ? placeOf(active) : undefined;
  if (active && open) return { place: open, path: nameOf(active) === SCRIPT ? dirOf(active) : active };
  const s = schemeAt(active);
  const node = s && get().sel.length === 1 ? s.nodes.find((n) => n.id === get().sel[0]) : undefined;
  const place = node && get().places.get(node.path);
  return place ? { place, path: node.path } : null;
}

/** Показывает ноду на её схеме. */
export function showNode(place: Place) {
  openFile(place.scheme);
  set((s) => ({ sel: [place.id], link: null, draft: null, edit: null, only: place.main ? s.only : { ...s.only, [place.scheme]: false } }));
  look(place.id, true);
}
export const openScript = (path: string, pin = true) => openFile(`${path}/${SCRIPT}`, { pin });
export const openCatalog = () => openFile(CATALOG, { pin: true });
