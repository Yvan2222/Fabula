import { create } from 'zustand';
import { api } from './api';
import { docs } from './docs';
import { tr } from './i18n';
import { CARD, CARD_TEXT, followPins, indexOf, locate, NO_PINS, type Pins } from './pins';
import { useSchemes, type Place } from './schemes';
import { setting, type Aspect, type Settings, type ViewId } from './settings';
import { applyMoved, confirm, fail, openFile, refresh, toast, useApp } from './store';
import { dirOf, extOf, isInside, nameOf, stemOf } from './tree';
import type { Entry, Moved } from './types';

/** Вкладка со всеми карточками. */
export const WORLD = ':world';
export const HOME = 'Мир';

export interface Form { path: string; name: string }
export interface CardData { view: string; aspect: string; color: string; tags: string[]; facts: [string, string][]; forms: Form[]; format: string; hide: string[]; pins: Pins }
export interface Card { path: string; name: string; data: CardData; brief: string; skins: string[] }
export const NO_DATA: CardData = { view: '', aspect: '', color: '', tags: [], facts: [], forms: [], format: '', hide: [], pins: NO_PINS };

/** Части карточки, которые можно спрятать. */
export const PARTS = ['model', 'text', 'facts', 'sounds', 'video', 'refs', 'used'] as const;
export type Part = (typeof PARTS)[number];

/** Правки с отменой. Название меняет папку, поэтому стоит отдельно от остального. */
interface Step { data?: [CardData, CardData]; name?: [string, string]; tag?: string; time: number }
interface State { all: Card[]; stacks: Record<string, { done: Step[]; undone: Step[] }>; section: string; query: string; saving: boolean }
const EMPTY = { all: [], stacks: {}, section: '', query: '', saving: false } satisfies State;
export const useWorld = create<State>(() => EMPTY);
const get = useWorld.getState;
const set = useWorld.setState;

export const cardAt = (path: string | null | undefined) => get().all.find((c) => c.path === path);
/** Карточка по своей папке или по описанию в ней. */
export const cardOf = (path: string | null | undefined) => (!path ? undefined : cardAt(path) ?? (nameOf(path) === CARD_TEXT ? cardAt(dirOf(path)) : undefined));
export const textOf = (card: { path: string }) => `${card.path}/${CARD_TEXT}`;
export const sectionOf = (path: string) => path.split('/')[1] ?? '';
export const isCardRecord = (path: string) => path.startsWith(`${HOME}/`) && nameOf(path) === CARD;
export const openCard = (path: string, pin = true) => openFile(`${path}/${CARD_TEXT}`, { pin });
export const openWorld = (section?: string) => { if (section !== undefined) set({ section }); openFile(WORLD, { pin: true }); };

/* Вид и цвет */

const USUAL: Record<string, 'cardChar' | 'cardItem' | 'cardMagic' | 'cardPlace'> = { Персонажи: 'cardChar', Предметы: 'cardItem', Магия: 'cardMagic', Локации: 'cardPlace' };
export const usualView = (section: string, s: Settings = setting()): ViewId => s[USUAL[section] ?? 'cardOther'];
export const viewOf = (card: Card, s: Settings = setting()): ViewId => (['portrait', 'tooltip', 'circle', 'panorama'].includes(card.data.view) ? (card.data.view as ViewId) : usualView(sectionOf(card.path), s));
export const PLAIN = '#B7C0CC';
export const colourOf = (card: Card, aspects: Aspect[] = setting().aspects): string => (/^#[0-9a-f]{6}$/i.test(card.data.color) ? card.data.color : aspects.find((a) => a.name === card.data.aspect)?.color ?? PLAIN);

/** Разделы мира: папки внутри «Мир», сначала четыре обычных. */
export function sections(entries: Entry[]): string[] {
  const own = entries.filter((e) => e.dir && dirOf(e.path) === HOME).map((e) => nameOf(e.path));
  const usual = Object.keys(USUAL);
  return [...usual, ...own.filter((n) => !usual.includes(n)).sort((a, b) => a.localeCompare(b, 'ru'))];
}

/* Модели */

/** Форматы, которые программа умеет показывать. GLTF — тот же GLB, только разложенный на файлы. */
const ORDER = ['obj', 'glb', 'gltf', 'fbx', 'bbmodel'];
export const canShow = (path: string) => ORDER.includes(extOf(path));
export interface FormLook { key: string; name: string; path: string; files: string[]; pin: string | null; missing: boolean }

/** Облики карточки: записанные человеком и модели, которые просто лежат в её папке. Один облик может быть в нескольких форматах. */
export function formsOf(card: Card, entries: Entry[], usual: string = setting().modelFormat): FormLook[] {
  const want = card.data.format || usual;
  const index = indexOf(entries);
  const groups = new Map<string, string[]>();
  const key = (p: string) => (isInside(p, card.path) ? `${card.path}:${stemOf(p).toLowerCase()}` : `${dirOf(p)}:${stemOf(p).toLowerCase()}`);
  const dirs = new Set(card.data.forms.map((f) => dirOf(locate(f.path, index) ?? f.path)));
  for (const e of entries) if (!e.dir && canShow(e.path) && (isInside(e.path, card.path) || dirs.has(dirOf(e.path)))) { const k = key(e.path); groups.set(k, [...(groups.get(k) ?? []), e.path]); }
  const best = (files: string[]) => {
    const fits = (p: string) => extOf(p) === want || (want === 'glb' && extOf(p) === 'gltf');
    return files.find(fits) ?? [...files].sort((a, b) => ORDER.indexOf(extOf(a)) - ORDER.indexOf(extOf(b)))[0]!;
  };
  const out: FormLook[] = [];
  const used = new Set<string>();
  for (const f of card.data.forms) {
    // Записан мог быть OBJ, а теперь в папке лежит только GLB: облик тот же.
    const near = groups.get(key(f.path));
    const path = locate(f.path, index) ?? near?.[0] ?? null;
    const k = key(path ?? f.path);
    if (used.has(k)) continue;
    used.add(k);
    const files = groups.get(k) ?? [];
    out.push({ key: k, name: f.name || stemOf(f.path), path: files.length ? best(files) : f.path, files, pin: f.path, missing: !files.length });
  }
  for (const [k, files] of groups) if (!used.has(k) && isInside(files[0]!, card.path)) out.push({ key: k, name: stemOf(files[0]!), path: best(files), files, pin: null, missing: false });
  return out;
}

/* Запись на диск */

const waiting = new Map<string, ReturnType<typeof setTimeout> | null>();
let queue: Promise<unknown> = Promise.resolve();
function write(path: string): Promise<void> {
  clearTimeout(waiting.get(path) ?? undefined);
  waiting.set(path, null);
  const next = queue.then(async () => {
    const card = cardAt(path);
    const data = card?.data;
    try {
      if (data) await api.cardSave(path, data);
    } catch (e) {
      fail(e);
      waiting.delete(path);
      void loadCards().catch(() => {});
    }
    // Пока писали, человек мог поправить ещё что-то: тогда запись уже запланирована снова.
    if (waiting.get(path) === null) waiting.delete(path);
    set({ saving: waiting.size > 0 });
  });
  queue = next.catch(() => {});
  return next;
}
function put(path: string, data: CardData) {
  set((s) => ({ all: s.all.map((c) => (c.path === path ? { ...c, data } : c)), saving: true }));
  clearTimeout(waiting.get(path) ?? undefined);
  waiting.set(path, setTimeout(() => void write(path), 250));
}
export async function flushCards(inside = ''): Promise<void> {
  await Promise.all([...waiting].filter(([p, t]) => t && isInside(p, inside)).map(([p]) => write(p)));
  await queue;
}

let ticket = 0;
export async function loadCards(): Promise<void> {
  const mine = ++ticket;
  const got = await api.cards();
  if (mine !== ticket) return;
  // Несохранённую правку берём свою: на диске она появится через мгновение.
  set({ all: got.map((c) => (waiting.has(c.path) ? { ...c, data: cardAt(c.path)?.data ?? c.data } : c)).sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true })) });
}
export function forgetCards() {
  for (const t of waiting.values()) clearTimeout(t ?? undefined);
  waiting.clear();
  ticket++;
  set(EMPTY);
}

/* Правки */

function push(path: string, step: Step) {
  set((s) => {
    const done = s.stacks[path]?.done ?? [], last = done.at(-1);
    // Пока тянут ползунок цвета или правят одно поле, это один шаг отмены.
    const joined = step.tag && last?.tag === step.tag && step.time - last.time < 1500 && last.data && step.data ? { ...step, data: [last.data[0], step.data[1]] as [CardData, CardData] } : null;
    return { stacks: { ...s.stacks, [path]: { done: [...(joined ? done.slice(0, -1) : done).slice(-99), joined ?? step], undone: [] } } };
  });
}
/** Меняет карточку. `change` возвращает `null`, если менять нечего. Соседние правки с одной меткой отменяются вместе. */
export function editCard(path: string, change: (d: CardData) => CardData | null, tag?: string): boolean {
  const card = cardAt(path);
  const after = card && change(card.data);
  if (!after || JSON.stringify(after) === JSON.stringify(card.data)) return false;
  push(path, { data: [card.data, after], tag, time: Date.now() });
  put(path, after);
  return true;
}
export const patchCard = (path: string, patch: Partial<CardData>, tag?: string) => editCard(path, (d) => ({ ...d, ...patch }), tag);

async function retitle(path: string, name: string): Promise<string> {
  await flushCards();
  // Ссылки на карточку в текстах ядро перепишет само: тексты должны быть сохранены.
  await docs.flush();
  const { path: to } = await api.cardRename(path, name);
  if (to !== path) applyMoved([{ from: path, to }]);
  await refresh();
  return to;
}
/** Новое название. `false`, если не получилось. */
export async function renameCard(path: string, name: string): Promise<boolean> {
  const card = cardAt(path);
  name = name.trim();
  if (!card || name === card.name) return !!card;
  try {
    const to = await retitle(path, name);
    push(to, { name: [card.name, name], time: Date.now() });
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}
let moving = false;
export async function stepCard(path: string, back: boolean): Promise<void> {
  const stack = get().stacks[path], step = (back ? stack?.done : stack?.undone)?.at(-1);
  if (!stack || !step || moving) return;
  const i = back ? 0 : 1;
  if (step.name) {
    moving = true;
    try { path = await retitle(path, step.name[i]); } catch (e) { fail(e); return; } finally { moving = false; }
  }
  set((s) => {
    const now = s.stacks[path] ?? stack;
    return { stacks: { ...s.stacks, [path]: back ? { done: now.done.slice(0, -1), undone: [...now.undone, step] } : { done: [...now.done, { ...step, tag: undefined }], undone: now.undone.slice(0, -1) } } };
  });
  if (step.data) put(path, step.data[i]);
}

/** Файлы переехали: ядро поправило записи на диске, здесь догоняем то, что в памяти. */
export function movedCards(moved: Moved[], follow: (p: string) => string) {
  const go = (d: CardData): CardData => ({ ...d, forms: d.forms.map((f) => ({ ...f, path: follow(f.path) })), pins: followPins(d.pins, moved) });
  const step = (x: Step): Step => (x.data ? { ...x, data: [go(x.data[0]), go(x.data[1])] } : x);
  set((s) => ({
    all: s.all.map((c) => ({ ...c, path: follow(c.path), data: go(c.data) })),
    stacks: Object.fromEntries(Object.entries(s.stacks).map(([k, v]) => [follow(k), { done: v.done.map(step), undone: v.undone.map(step) }])),
  }));
}

/* Новые карточки и модели */

export async function createCard(section: string, name: string, view = ''): Promise<Card | null> {
  try {
    const card = await api.cardCreate(`${HOME}/${section}`, name, view || usualView(section));
    await refresh();
    return card;
  } catch (e) {
    fail(e);
    return null;
  }
}
/** Готовая папка с файлами становится карточкой. */
export async function makeCard(path: string): Promise<void> {
  try {
    const card = await api.cardMake(path, usualView(sectionOf(path)));
    await refresh();
    openCard(card.path);
  } catch (e) {
    fail(e);
  }
}

/** Приносит модели в карточку вместе с материалами и текстурами. */
export async function addModels(path: string, sources: string[]): Promise<void> {
  const t = tr();
  const card = cardAt(path);
  if (!card) return;
  const added: string[] = [];
  useApp.setState({ busy: true });
  for (const src of sources) {
    try {
      const bring = (replace: boolean) => api.cardModel(path, src, setting().drop, replace);
      added.push(await bring(false).catch(async (e: { code?: string }) => {
        if (e?.code !== 'exists') throw e;
        // Обычное дело: модель поправили в Blender и бросили ещё раз.
        useApp.setState({ busy: false });
        const yes = await confirm({ title: t('card.replace'), text: t('card.replaceText', { name: nameOf(src.replaceAll('\\', '/')) }), ok: t('card.replaceOk') });
        return yes ? bring(true) : '';
      }));
    } catch (e) {
      fail(e);
    }
  }
  useApp.setState({ busy: false });
  await refresh();
  linkModels(path, added.filter(Boolean));
}
/** Добавляет облики из моделей, которые уже лежат в проекте. Что в папке карточки, она показывает и сама. */
export function linkModels(path: string, models: string[]): void {
  const t = tr();
  const card = cardAt(path);
  if (!card || !models.length) return;
  const have = new Set(formsOf(card, useApp.getState().entries).flatMap((f) => f.files));
  const fresh = models.filter((m) => !have.has(m));
  if (fresh.length) editCard(path, (d) => ({ ...d, forms: [...d.forms, ...fresh.map((m) => ({ path: m, name: '' }))] }));
  toast(models.length === 1 ? t('node.pinnedOne', { what: stemOf(models[0]!), name: card.name }) : t.n('node.pinned', models.length, { name: card.name }), { key: 'pin' });
}

/* Связь с сюжетом */

/** Карточка, на которую указывает закрепление. Если папку перенесли в Проводнике, узнаём её по имени. */
export function findCard(pin: string, all: Card[] = get().all): Card | undefined {
  const exact = all.find((c) => c.path === pin);
  if (exact) return exact;
  const same = all.filter((c) => nameOf(c.path) === nameOf(pin));
  return same.length === 1 ? same[0] : undefined;
}
/** Ноды, в которых участвует карточка, по порядку сюжета. */
export function scenesOf(path: string): { place: Place; path: string }[] {
  const { all, places } = useSchemes.getState();
  const cards = get().all;
  const out: { place: Place; path: string }[] = [];
  for (const s of all) for (const n of s.nodes) { const place = places.get(n.path); if (place && n.pins.cards.some((p) => findCard(p, cards)?.path === path)) out.push({ place, path: n.path }); }
  return out.sort((a, b) => a.place.scheme.localeCompare(b.place.scheme, 'ru', { numeric: true }) || a.place.num.localeCompare(b.place.num, 'ru', { numeric: true }));
}
