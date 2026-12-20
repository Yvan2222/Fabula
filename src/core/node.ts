import { create } from 'zustand';
import { api } from './api';
import { tr } from './i18n';
import { createLine, pinFor, pinOf, deleteLine, findLine, useLines, type Line } from './lines';
import { accepts, HOME, reordered, slotFor, withoutPin, withPins, type Pins, type Slot } from './pins';
import { setPins, undo, useSchemes, type Place } from './schemes';
import { setting } from './settings';
import { fail, importFiles, refresh, remove, toast, useApp } from './store';
import { kindOf, nameOf, stemOf } from './tree';
import type { Source } from './types';

/** Действия с материалами ноды. */
export type Spot = { place: Place; path: string };

/** Список для выбора реплик или файлов: открывается поверх ноды. */
export interface Picker { at: Spot; slot: Slot; query: string }
export const usePicker = create<{ now: Picker | null }>(() => ({ now: null }));
export const openPicker = (at: Spot, slot: Slot, query = '') => usePicker.setState({ now: { at, slot, query } });

const pinsOf = (p: Place): Pins | undefined => useSchemes.getState().all.find((s) => s.path === p.scheme)?.nodes.find((n) => n.id === p.id)?.pins;
const bySlot = (list: [Slot, string][]) => {
  const out = new Map<Slot, string[]>();
  for (const [slot, path] of list) out.set(slot, [...(out.get(slot) ?? []), path]);
  return out;
};

/** Закрепляет сразу в несколько разделов одним шагом отмены и говорит, что получилось. */
async function pinAll({ place }: Spot, list: [Slot, string][], quiet = false): Promise<void> {
  if (!list.length) return;
  const t = tr();
  const before = pinsOf(place);
  const done = await setPins(place.scheme, place.id, (pins) => {
    let next: Pins | null = null;
    for (const [slot, paths] of bySlot(list)) next = withPins(next ?? pins, slot, paths) ?? next;
    return next;
  });
  if (quiet) return;
  const after = pinsOf(place);
  if (!done || !before || !after) return toast(t('node.already', { name: place.name }), { key: 'pin' });
  const n = (['refs', 'boards', 'lines', 'sounds'] as const).reduce((sum, s) => sum + after[s].length - before[s].length, 0);
  const first = list[0]!, what = first[0] === 'lines' ? (findLine(first[1], useLines.getState().list)?.who ?? '') : stemOf(first[1]);
  toast(n === 1 ? t('node.pinnedOne', { what, name: place.name }) : t.n('node.pinned', n, { name: place.name }), { key: 'pin', action: { name: t('common.undo'), run: () => void undo(place.scheme) } });
}

/** Закрепляет то, что уже лежит в проекте. Раздел подсказывает место, куда бросили, а если файл туда не подходит, выбираем сами. */
export async function pinPaths(at: Spot, paths: string[], slot: Slot | null): Promise<void> {
  const { tree, entries } = useApp.getState();
  const isDir = new Map(entries.map((e) => [e.path, e.dir]));
  const list: [Slot, string][] = [];
  let odd = 0;
  for (const path of paths) {
    const files = isDir.get(path) ? (tree.get(path) ?? []).filter((e) => !e.dir).map((e) => e.path) : undefined;
    const to = slot && accepts(slot, path, files) ? slot : slotFor(path, files);
    if (to === 'lines') { openPicker(at, 'lines', stemOf(path)); continue; }
    if (!to) { odd++; continue; }
    if (files && to === 'sounds') for (const f of files) { if (kindOf(f) === 'audio') list.push(['sounds', f]); } else list.push([to, path]);
  }
  if (odd && !list.length) toast(tr()('node.cantPin'));
  await pinAll(at, list);
}

const homeOf = (slot: Slot) => useApp.getState().tree.get('')?.find((e) => e.dir && e.path.toLowerCase() === HOME[slot].toLowerCase())?.path ?? HOME[slot];

/** Файлы из Проводника: ложатся в свой каталог и закрепляются. */
export async function bringTo(at: Spot, sources: string[], slot: Slot | null): Promise<void> {
  const list: [Slot, string][] = [];
  const odd: string[] = [];
  useApp.setState({ busy: true });
  try {
    for (const src of await api.look(sources)) {
      const name = src.path.replaceAll('\\', '/').replace(/\/+$/, '');
      const files = src.dir ? src.files : undefined;
      const bare = name.slice(name.lastIndexOf('/') + 1);
      const to = slot && accepts(slot, bare, files) ? slot : slotFor(bare, files);
      if (!to || to === 'lines') { odd.push(src.path); continue; }
      const path = await api.adopt(src.path, homeOf(to), setting().drop);
      list.push(...pinsFrom(src, to, path));
    }
  } catch (e) {
    fail(e);
  }
  useApp.setState({ busy: false });
  await refresh();
  await pinAll(at, list);
  // Тексты и модели закрепить нельзя, но терять брошенное тоже не годится: они уходят в свои каталоги.
  if (odd.length) await importFiles(odd, null, false);
}
const pinsFrom = (src: Source, slot: Slot, path: string): [Slot, string][] =>
  src.dir && slot === 'sounds' ? src.files.filter((f) => kindOf(f) === 'audio').map((f) => ['sounds', `${path}/${f}`]) : [[slot, path]];

/** Картинка из буфера обмена становится референсом. */
export async function pastePicture(at: Spot, file: File): Promise<void> {
  const ext = { 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp' }[file.type] ?? 'png';
  const d = new Date(), two = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
  try {
    const path = await api.put(homeOf('refs'), `${tr()('node.pasted')} ${stamp}.${ext}`, new Uint8Array(await file.arrayBuffer()));
    await refresh();
    await pinAll(at, [['refs', path]]);
  } catch (e) {
    fail(e);
  }
}

/** Убирает из ноды. Сам файл остаётся в каталоге, а лежащий прямо в папке ноды уходит в корзину. */
export async function unpin({ place }: Spot, slot: Slot, item: { pin: string; path: string; own: boolean }, name = nameOf(item.path)): Promise<void> {
  if (item.own) return remove([item.path]);
  const t = tr();
  if (await setPins(place.scheme, place.id, (p) => withoutPin(p, slot, item.pin))) {
    toast(t('node.unpinned', { name }), { key: 'pin', action: { name: t('common.undo'), run: () => void undo(place.scheme) } });
  }
}
export const movePin = ({ place }: Spot, slot: Slot, from: number, to: number) => setPins(place.scheme, place.id, (p) => reordered(p, slot, from, to));
/** Переносит закрепление в другой раздел: картинку из референсов в раскадровки и обратно. */
export const toSlot = ({ place }: Spot, from: Slot, to: Slot, pin: string) =>
  setPins(place.scheme, place.id, (p) => { const rest = withoutPin(p, from, pin) ?? p; return withPins(rest, to, [pin]) ?? (rest === p ? null : rest); });
export const setFps = ({ place }: Spot, pin: string, fps: number) => setPins(place.scheme, place.id, (p) => ({ ...p, boards: p.boards.map((b) => (b.path === pin ? { ...b, fps } : b)) }));
export const setPeek = ({ place }: Spot, peek: boolean) => setPins(place.scheme, place.id, (p) => (p.peek === peek ? null : { ...p, peek }));

/* Реплики */

export async function addLine(at: Spot, who: string, text: string): Promise<boolean> {
  try {
    const pin = await createLine(who, text);
    await pinAll(at, [['lines', pin]], true);
    void refresh();
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}
/** Закрепляет готовые реплики из каталога. */
export async function pinLines(at: Spot, lines: Line[]): Promise<void> {
  const pins: string[] = [];
  try {
    for (const line of lines) { const pin = await pinFor(line); if (pin) pins.push(pin); }
  } catch (e) {
    fail(e);
  }
  await pinAll(at, pins.map((p) => ['lines', p]));
}
/** Делает ноде свою копию реплики, чтобы правка не меняла другие сцены. */
export async function splitLine({ place }: Spot, pin: string, line: Line): Promise<void> {
  try {
    const own = await createLine(line.who, line.text);
    await setPins(place.scheme, place.id, (p) => ({ ...p, lines: p.lines.map((x) => (x === pin ? own : x)) }));
    void refresh();
  } catch (e) {
    fail(e);
  }
}
export async function eraseLine(at: Spot, pin: string, line: Line): Promise<void> {
  try {
    await setPins(at.place.scheme, at.place.id, (p) => withoutPin(p, 'lines', pin));
    await deleteLine(line);
    const t = tr();
    toast(t('node.lineErased', { who: line.who }), { action: { name: t('common.undo'), run: () => void addLine(at, line.who, line.text) } });
    void refresh();
  } catch (e) {
    fail(e);
  }
}
/** В скольких ещё нодах стоит та же реплика. */
export function sharedWith(line: Line, id: string): number {
  const list = useLines.getState().list;
  let n = 0;
  for (const s of useSchemes.getState().all) for (const node of s.nodes) if (node.id !== id && node.pins.lines.some((p) => p === pinOf(line.file, line.id!) || findLine(p, list) === line)) n++;
  return n;
}
