import { create } from 'zustand';
import { api } from './api';
import { docs, useDocs } from './docs';
import { CATALOG, clampZoom, MAP, NODE, type View } from './graph';
import { tr, type Key } from './i18n';
import { flushLines, forgetLines, loadLines } from './lines';
import type { Slot } from './pins';
import { stopSound } from './player';
import { copyScheme, editNode, flushSchemes, forgetSchemes, isScheme, loadSchemes, movedFiles, movedSchemes, placeOf, ranks, settled, useSchemes } from './schemes';
import { setting, useSettings, type Section } from './settings';
import { build, dirOf, follow, hasCatalogs, homeFor, isInside, kindOf, nameOf, topmost, type Tree } from './tree';
import { cardAt, cardOf, flushCards, forgetCards, HOME as WORLD_HOME, isCardRecord, loadCards, movedCards, renameCard, WORLD } from './world';
import { forgetLinks, planLinks } from './links';
import { asError, type Entry, type Moved, type Project } from './types';

export interface Tab { path: string; pinned: boolean }
export interface Toast { id: number; text: string; bad?: boolean; /** Новое сообщение с тем же ключом встаёт на место прежнего. */ key?: string; action?: { name: string; run: () => void }; /** Не исчезает само, пока его не закроют. */ stay?: boolean }
export interface MenuItem { name: string; keys?: string; danger?: boolean; line?: boolean; run: () => void }
export interface Menu { x: number; y: number; items: MenuItem[] }
export interface Ask { title: string; text?: string; ok: string; danger?: boolean; input?: { value: string; label: string; check?: (v: string) => string }; done: (v: string | null) => void }
export type Draft = { mode: 'rename'; path: string } | { mode: 'file' | 'folder'; dir: string };

interface App {
  project: Project | null;
  busy: boolean;
  entries: Entry[];
  tree: Tree;
  truncated: boolean;
  open: ReadonlySet<string>;
  picked: string[];
  tabs: Tab[];
  active: string | null;
  jump: { path: string; line: number; n: number } | null;
  draft: Draft | null;
  section: Section | null;
  palette: boolean;
  toasts: Toast[];
  menu: Menu | null;
  ask: Ask | null;
  over: string | null;
  /** Нода, над которой держат файл, и её раздел, если он известен. */
  pinOver: { node: string; slot: Slot | null } | null;
}

const EMPTY = {
  project: null, entries: [], tree: build([]), truncated: false, open: new Set<string>(), picked: [], tabs: [], active: null, jump: null, draft: null, over: null, pinOver: null,
} satisfies Partial<App>;

export const useApp = create<App>(() => ({ ...EMPTY, busy: false, section: null, palette: false, toasts: [], menu: null, ask: null }));
const get = useApp.getState;
const set = useApp.setState;

/* Сообщения и вопросы */

let nextToast = 1;
export function toast(text: string, more: Omit<Toast, 'id' | 'text'> = {}) {
  const id = nextToast++;
  set((s) => ({ toasts: [...s.toasts.filter((x) => !more.key || x.key !== more.key).slice(-3), { id, text, ...more }] }));
  if (!more.stay) setTimeout(() => dismiss(id), more.action || more.bad ? 9000 : 4000);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));

const KNOWN = new Set(['badtitle', 'missing', 'denied', 'exists', 'busy', 'full', 'badname', 'intoself', 'notext', 'toobig', 'badjson', 'badcopy', 'nowatch', 'shell']);
export function errorText(e: unknown): string {
  const { code, detail } = asError(e);
  return tr()(`err.${KNOWN.has(code) ? code : 'io'}` as Key, { detail });
}
export const fail = (e: unknown) => toast(errorText(e), { bad: true });

export const confirm = (q: Omit<Ask, 'done' | 'input'>) => new Promise<boolean>((done) => set({ ask: { ...q, done: (v) => (set({ ask: null }), done(v !== null)) } }));
export const prompt = (q: Omit<Ask, 'done'>) => new Promise<string | null>((done) => set({ ask: { ...q, done: (v) => (set({ ask: null }), done(v)) } }));

/* Проект */

let now: Promise<void> | null = null;
let next: Promise<void> | null = null;
/** Перечитывает проект. Обещание выполняется после прохода, который начался не раньше вызова. */
export function refresh(): Promise<void> {
  if (!now) return (now = pass().finally(() => { now = null; }));
  return (next ??= now.then(() => { next = null; return refresh(); }));
}

/** Записи схем и карточек нужны программе, а человеку в дереве мешают. */
export const isService = (path: string) => (path.startsWith('Схемы/') && [MAP, NODE].includes(nameOf(path))) || isCardRecord(path);
const visible = (entries: Entry[]) => (setting().hidden ? entries : entries.filter((e) => !isService(e.path)));
export const rebuildTree = () => set((s) => ({ tree: build(visible(s.entries), ranks()) }));

async function pass() {
  const { project } = get();
  if (!project) return;
  try {
    const got = await api.list(setting().hidden);
    const there = new Map(got.entries.map((e) => [e.path, e.dir]));
    if (got.entries.some((e) => nameOf(e.path) === MAP) || useSchemes.getState().all.length) await loadSchemes();
    if (got.entries.some((e) => e.path.startsWith(`${WORLD_HOME}/`))) await loadCards(); else forgetCards();
    if (get().project !== project) return;
    await loadLines(got.entries);
    if (get().project !== project) return;
    planLinks(got.entries);
    const alive = (path: string) => path === CATALOG || path === WORLD || (there.get(path) ? isScheme(path) : there.has(path));
    set((s) => ({
      entries: got.entries, tree: build(visible(got.entries), ranks()), truncated: got.truncated,
      picked: s.picked.filter((p) => there.has(p)),
      // Картинка или видео, которых больше нет, закрываются сами. Текст остаётся: в нём могли быть правки.
      tabs: s.tabs.filter((t) => alive(t.path) || got.truncated || docs.get(t.path)),
    }));
    const { tabs, active } = get();
    if (active && !tabs.some((t) => t.path === active)) set({ active: tabs.at(-1)?.path ?? null });
  } catch (e) {
    fail(e);
  }
}

interface SavedState { open?: unknown; tabs?: unknown; active?: unknown; views?: unknown }
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

const readViews = (v: unknown) =>
  Object.fromEntries(
    Object.entries((v ?? {}) as Record<string, Partial<View>>).filter((e): e is [string, View] => [e[1]?.x, e[1]?.y, e[1]?.z].every(Number.isFinite) && clampZoom(e[1].z!) === e[1].z),
  );

async function enter(start: () => Promise<Project>): Promise<boolean> {
  if (get().busy) return false;
  set({ busy: true });
  try {
    if (get().project && !(await leave())) return false;
    const project = await start();
    set({ ...EMPTY, project });
    // Тексты прошлого проекта уже сохранены. У другого проекта могут быть файлы с теми же путями, и старый текст не должен их подменить.
    docs.drop('');
    forgetSchemes();
    forgetCards();
    forgetLines();
    forgetLinks();
    stopSound();
    const saved = JSON.parse((await api.stateLoad().catch(() => null)) ?? '{}') as SavedState;
    await refresh();
    const files = new Set(get().entries.filter((e) => !e.dir).map((e) => e.path));
    const tabs = strings(saved.tabs).filter((p) => files.has(p) || p === CATALOG || p === WORLD || isScheme(p)).map((path) => ({ path, pinned: true }));
    const active = tabs.find((t) => t.path === saved.active)?.path ?? tabs[0]?.path ?? null;
    useSchemes.setState({ views: readViews(saved.views) });
    set({ open: new Set(strings(saved.open)), tabs, active });
    const { recent } = setting();
    useSettings.getState().set({ recent: [{ path: project.path, name: project.name }, ...recent.filter((r) => r.path !== project.path)].slice(0, 8) });
    void housekeeping();
    if (setting().watch) await api.watch(true).catch(fail);
    return true;
  } catch (e) {
    fail(e);
    return false;
  } finally {
    set({ busy: false });
  }
}

/** Ежедневная копия и чистка старой корзины. */
export async function housekeeping() {
  if (!get().project) return;
  const s = setting();
  await api.copyDaily(s.copies).catch(fail);
  await api.trashPurge(s.trash).catch(fail);
}

export const openProject = (path: string) => enter(() => api.open(path));
export const createProject = (parent: string, name: string) => enter(() => api.create(parent, name));
/** Открывает проект, а если его ещё нет — создаёт. Так открывается учебный проект. */
export const openOrCreate = (parent: string, name: string, path: string) =>
  enter(() => api.create(parent, name).catch((e: { code?: string }) => (e?.code === 'exists' ? api.open(path) : Promise.reject(e))));

/** Сохраняет всё перед уходом. `false`, если человек решил остаться. */
export async function leave(): Promise<boolean> {
  await settled();
  await flushSchemes();
  await flushCards();
  await flushLines().catch(fail);
  const stuck = await docs.flush();
  if (stuck.length) {
    const t = tr();
    const yes = await confirm({ title: t('ask.unsaved'), text: t('ask.unsavedText', { files: stuck.map((d) => nameOf(d.path)).join(', ') }), ok: t('ask.unsavedOk'), danger: true });
    if (!yes) return false;
  }
  await saveState().catch(() => {});
  return true;
}

export async function closeProject() {
  if (!(await leave())) return;
  await api.close().catch(() => {});
  docs.drop('');
  forgetSchemes();
  forgetCards();
  forgetLines();
  forgetLinks();
  stopSound();
  set({ ...EMPTY });
}

export async function fillCatalogs() {
  try {
    await api.fill();
    await refresh();
  } catch (e) {
    fail(e);
  }
}
export const needsCatalogs = (tree: Tree) => !hasCatalogs(tree);

let stateTimer: ReturnType<typeof setTimeout> | undefined;
async function saveState() {
  clearTimeout(stateTimer);
  const s = get();
  if (s.project) await api.stateSave(JSON.stringify({ open: [...s.open], tabs: s.tabs.map((t) => t.path), active: s.active, views: useSchemes.getState().views }));
}
useApp.subscribe((s, old) => {
  if (s.project && s.project === old.project && (s.open !== old.open || s.tabs !== old.tabs || s.active !== old.active)) planState();
});
function planState() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => void saveState().catch(() => {}), 800);
}
/** Запоминает место и масштаб схемы. */
export function keepView(path: string, view: View) {
  useSchemes.setState((s) => ({ views: { ...s.views, [path]: view } }));
  planState();
}

/** Сообщение от слежения за папкой. Пустая строка в списке значит, что часть событий потерялась. */
export async function onDisk(paths: string[]) {
  await refresh();
  await docs.recheck(paths.includes('') ? [] : paths);
}

/* Вкладки */

export function openFile(path: string, opts: { pin?: boolean; line?: number } = {}) {
  // У карточки в дереве отмечаем её папку, а не файл с описанием внутри.
  const at = cardOf(path)?.path ?? path;
  set((s) => {
    const have = s.tabs.find((t) => t.path === path);
    let tabs = s.tabs;
    if (have) {
      if (opts.pin && !have.pinned) tabs = tabs.map((t) => (t === have ? { ...t, pinned: true } : t));
    } else {
      // Вкладка «на посмотреть» одна: следующий файл встаёт на её место.
      const tab = { path, pinned: !!opts.pin };
      const at = tabs.findIndex((t) => !t.pinned);
      tabs = at >= 0 && !opts.pin ? tabs.map((t, i) => (i === at ? tab : t)) : [...tabs, tab];
    }
    return { tabs, active: path, picked: [at], jump: opts.line ? { path, line: opts.line, n: (s.jump?.n ?? 0) + 1 } : s.jump };
  });
  reveal(at);
  void dropClosed();
}

/** Раскрывает папки до файла. */
export function reveal(path: string) {
  const need: string[] = [];
  for (let d = dirOf(path); d; d = dirOf(d)) need.push(d);
  set((s) => (need.every((d) => s.open.has(d)) ? s : { open: new Set([...s.open, ...need]) }));
}

export const pin = (path: string) => set((s) => (s.tabs.some((t) => t.path === path && !t.pinned) ? { tabs: s.tabs.map((t) => (t.path === path ? { ...t, pinned: true } : t)) } : s));

/** Освобождает тексты, у которых больше нет вкладки. */
async function dropClosed() {
  const { info } = useDocs.getState();
  for (const path of Object.keys(info)) {
    if (get().tabs.some((t) => t.path === path)) continue;
    const doc = docs.get(path);
    if (!doc) continue;
    await docs.save(doc);
    if (!docs.dirty(doc) && !get().tabs.some((t) => t.path === path)) docs.drop(path);
    else if (docs.dirty(doc)) set((s) => (s.tabs.some((t) => t.path === path) ? s : { tabs: [...s.tabs, { path, pinned: true }] }));
  }
}

export async function closeTab(path: string) {
  const doc = docs.get(path);
  if (doc) {
    await docs.save(doc);
    if (docs.dirty(doc)) {
      const t = tr();
      const yes = await confirm({ title: t('ask.unsaved'), text: t('ask.unsavedText', { files: nameOf(path) }), ok: t('ask.unsavedOk'), danger: true });
      if (!yes) return;
    }
  }
  set((s) => {
    const i = s.tabs.findIndex((t) => t.path === path);
    const tabs = s.tabs.filter((t) => t.path !== path);
    return { tabs, active: s.active === path ? (tabs[Math.min(i, tabs.length - 1)]?.path ?? null) : s.active };
  });
  docs.drop(path);
}

export async function closeTabs(keep: (path: string) => boolean) {
  for (const t of [...get().tabs]) if (!keep(t.path)) await closeTab(t.path);
}

export function stepTab(by: number) {
  const { tabs, active } = get();
  if (!tabs.length) return;
  const i = tabs.findIndex((t) => t.path === active);
  openFile(tabs[(i + by + tabs.length) % tabs.length]!.path);
}

/* Каталог */

export const toggle = (dir: string, on?: boolean) =>
  set((s) => {
    const open = new Set(s.open);
    if (on ?? !open.has(dir)) open.add(dir);
    else open.delete(dir);
    return { open };
  });
export const collapseAll = () => set({ open: new Set() });
export const pick = (paths: string[]) => set({ picked: paths });

/** Папка, в которую попадёт новый файл: выбранная или та, где лежит выбранный файл. */
export function currentDir(): string {
  const { picked, active, entries } = get();
  const path = picked.at(-1) ?? active;
  if (!path) return '';
  return entries.find((e) => e.path === path)?.dir ? path : dirOf(path);
}

export function startDraft(draft: Draft) {
  if (draft.mode !== 'rename' && draft.dir) toggle(draft.dir, true);
  if (draft.mode === 'rename') reveal(draft.path);
  useSettings.getState().set({ treeOpen: true });
  set({ draft });
}

/** Папки и файлы переехали: вкладки, тексты и раскрытые папки идут за ними. */
export function applyMoved(moved: Moved[]) {
  docs.moved(moved, follow);
  movedFiles(moved);
  movedSchemes((p) => follow(p, moved));
  movedCards(moved, (p) => follow(p, moved));
  set((s) => ({
    tabs: s.tabs.map((t) => ({ ...t, path: follow(t.path, moved) })),
    active: s.active && follow(s.active, moved),
    open: new Set([...s.open].map((p) => follow(p, moved))),
    picked: s.picked.map((p) => follow(p, moved)),
  }));
}

/** Новому тексту без расширения добавляем `.md`. */
export const withExt = (name: string) => (/\.[a-z0-9]{1,8}$/i.test(name) ? name : `${name}.md`);

export async function createFile(dir: string, name: string, folder: boolean): Promise<boolean> {
  try {
    const path = await api.make(dir, folder ? name.trim() : withExt(name.trim()), folder);
    await refresh();
    set({ draft: null });
    if (folder) pick([path]);
    else openFile(path, { pin: true });
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

export async function rename(path: string, name: string): Promise<boolean> {
  name = name.trim();
  if (name === nameOf(path)) {
    set({ draft: null });
    return true;
  }
  const place = useSchemes.getState().places.get(path);
  if (place) {
    const node = useSchemes.getState().all.find((s) => s.path === place.scheme)?.nodes.find((n) => n.id === place.id);
    const ok = await editNode(place.scheme, place.id, name, node?.note ?? '');
    if (ok) set({ draft: null });
    return ok;
  }
  if (cardAt(path)) {
    const ok = await renameCard(path, name);
    if (ok) set({ draft: null });
    return ok;
  }
  try {
    // Ссылки на переименованное ядро перепишет во всех текстах, поэтому сохраняем все.
    await docs.flush();
    await flushSchemes(path);
    await flushCards();
    await flushLines();
    const to = await api.rename(path, name);
    applyMoved([{ from: path, to }]);
    set({ draft: null });
    await refresh();
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

export async function move(paths: string[], dir: string) {
  const list = topmost(paths).filter((p) => dirOf(p) !== dir);
  if (!list.length) return;
  try {
    await flushLines();
    await flushCards();
    await docs.flush();
    for (const p of list) await flushSchemes(p);
    applyMoved(await api.move(list, dir));
    if (dir) toggle(dir, true);
    await refresh();
  } catch (e) {
    fail(e);
    await refresh();
  }
}

export async function duplicate(path: string) {
  try {
    if (isScheme(path)) return void copyScheme(path);
    await docs.flush(path);
    await flushCards(path);
    const to = await api.duplicate(path);
    await refresh();
    pick([to]);
  } catch (e) {
    fail(e);
  }
}

/** Закрывает вкладки всего, что лежало в этих папках. Сохранить тексты нужно до этого. */
export function closeInside(list: string[]) {
  for (const p of list) docs.drop(p);
  set((s) => {
    const tabs = s.tabs.filter((x) => !list.some((p) => isInside(x.path, p)));
    return { tabs, active: tabs.some((x) => x.path === s.active) ? s.active : (tabs.at(-1)?.path ?? null) };
  });
}

export async function remove(paths: string[]) {
  const list = topmost(paths);
  if (!list.length) return;
  const t = tr();
  try {
    for (const p of list) { await docs.flush(p); await flushSchemes(p); await flushCards(p); }
    const names = list.map(titleOf);
    const gone = await api.trash(list);
    closeInside(list);
    set({ picked: [] });
    await refresh();
    const text = list.length === 1 ? t('toast.trashed', { name: names[0]! }) : t.n('toast.trashedMany', list.length);
    toast(text, { action: { name: t('common.undo'), run: () => void restoreTrash(gone.map((g) => g.id)) } });
  } catch (e) {
    fail(e);
    await refresh();
  }
}

export async function restoreTrash(ids: string[]) {
  try {
    const back = await api.trashRestore(ids);
    await refresh();
    back.forEach(reveal);
    pick(back);
  } catch (e) {
    fail(e);
  }
}

/** Файлы из Проводника. Без указанной папки каждый уходит в свой каталог. */
export async function importFiles(sources: string[], dir: string | null, show = true) {
  const { tree } = get();
  const groups = new Map<string, string[]>();
  for (const src of sources) {
    const to = dir ?? homeFor(src, tree);
    groups.set(to, [...(groups.get(to) ?? []), src]);
  }
  const t = tr();
  const added: string[] = [];
  set({ busy: true });
  try {
    for (const [to, list] of groups) added.push(...(await api.import(list, to, setting().drop)));
  } catch (e) {
    fail(e);
  }
  set({ busy: false });
  await refresh();
  if (!added.length) return;
  if (show) {
    added.forEach(reveal);
    pick(added);
  }
  const places = [...new Set(added.map(dirOf))].map((d) => `«${d || get().project?.name}»`).join(', ');
  toast(t.n('toast.added', added.length, { where: places }));
  if (show && added.length === 1 && kindOf(added[0]!) !== 'other' && !get().entries.find((e) => e.path === added[0])?.dir) openFile(added[0]!);
}

/** Как назвать файл для человека: у сценария ноды это название ноды, у описания карточки — её имя. */
export const titleOf = (path: string) => placeOf(path)?.name ?? cardOf(path)?.name ?? nameOf(path);
