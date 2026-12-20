import { create } from 'zustand';
import { api } from './api';
import { docs } from './docs';
import { catalogOf, dirOf, kindOf, nameOf, stemOf } from './tree';
import { asError, type Entry } from './types';

/** Реплики лежат в файлах персонажей, по одной на абзац. Метка `^номер` в конце строки — как в Obsidian. */
export interface Line { file: string; row: number; id: string | null; who: string; text: string }

const ROW = /^(\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?)(.*?)(?:\s+\^([A-Za-z0-9-]+))?\s*$/;
const WHO = /^(\**)([^:*]{1,60}?)\1?\s*:\1?\s+(\S.*)$/;
const fold = (s: string) => s.trim().toLowerCase().replaceAll('ё', 'е');

interface Cut { lead: string; who: string; whoRaw: string; text: string; id: string | null }
/** Разбирает строку на начало списка, имя, текст и метку. Имя перед двоеточием считаем именем, только если такой персонаж есть. */
function cut(row: string, known: ReadonlySet<string>): Cut | null {
  const m = ROW.exec(row);
  if (!m?.[2] || /^(#{1,6}\s|```|~~~|<!--)/.test(m[2]) || /^([-*_]\s*){3,}$/.test(row.trim())) return null;
  const who = WHO.exec(m[2]);
  const named = who && known.has(fold(who[2]!)) ? who : null;
  return { lead: m[1]!, who: named?.[2]?.trim() ?? '', whoRaw: named ? m[2].slice(0, m[2].length - named[3]!.length) : '', text: named?.[3] ?? m[2], id: m[3] ?? null };
}

export function parseLines(file: string, text: string, people: string[]): Line[] {
  const known = new Set(people.map(fold));
  const out: Line[] = [];
  let code = false;
  text.split('\n').forEach((raw, row) => {
    if (/^\s*(```|~~~)/.test(raw)) { code = !code; return; }
    const c = code || !raw.trim() ? null : cut(raw, known);
    if (c) out.push({ file, row, id: c.id, who: c.who || stemOf(file), text: c.text });
  });
  return out;
}

export const pinOf = (file: string, id: string) => `${file}#^${id}`;
export const splitPin = (pin: string) => { const i = pin.lastIndexOf('#^'); return i < 0 ? { file: pin, id: '' } : { file: pin.slice(0, i), id: pin.slice(i + 2) }; };
export const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/* Правки текста файла */

export function addTo(text: string, line: string, id: string): string {
  const body = text.replace(/\s+$/, '');
  return `${body}${body ? '\n\n' : ''}${flat(line)} ^${id}\n`;
}
const rowWith = (rows: string[], id: string) => rows.findIndex((r) => ROW.exec(r)?.[3] === id);
export function setIn(text: string, id: string, next: string, people: string[]): string | null {
  const rows = text.split('\n'), i = rowWith(rows, id);
  const c = i < 0 ? null : cut(rows[i]!, new Set(people.map(fold)));
  if (!c) return null;
  rows[i] = `${c.lead}${c.whoRaw}${flat(next)} ^${id}`;
  return rows.join('\n');
}
/** Ставит метку строке, у которой её ещё нет. Строку ищем по месту, а если файл успел измениться — по тексту. */
export function markIn(text: string, line: Line, id: string): string | null {
  const rows = text.split('\n');
  const fits = (r: string | undefined) => r !== undefined && !ROW.exec(r)?.[3] && r.trimEnd().endsWith(line.text);
  const i = fits(rows[line.row]) ? line.row : rows.findIndex(fits);
  if (i < 0) return null;
  rows[i] = `${rows[i]!.trimEnd()} ^${id}`;
  return rows.join('\n');
}
export function dropFrom(text: string, id: string): string | null {
  const rows = text.split('\n'), i = rowWith(rows, id);
  if (i < 0) return null;
  // Вместе с абзацем уходит одна пустая строка, чтобы в файле не копились дыры.
  rows.splice(i, rows[i + 1]?.trim() === '' && (i === 0 || rows[i - 1]!.trim() === '') ? 2 : 1);
  return rows.join('\n');
}

/* Все реплики проекта */

interface State { files: ReadonlyMap<string, { key: string; text: string }>; list: Line[]; people: string[] }
const EMPTY: State = { files: new Map(), list: [], people: [] };
export const useLines = create<State>(() => EMPTY);
const get = useLines.getState;
const LIMIT = 2 * 1024 * 1024;

const order = new Intl.Collator(['ru', 'en'], { numeric: true, sensitivity: 'base' });
function peopleIn(entries: Entry[]): string[] {
  const out = new Map<string, string>();
  for (const e of entries) {
    const hero = dirOf(e.path) === 'Мир/Персонажи' && (e.dir || kindOf(e.path) === 'text');
    const file = !e.dir && catalogOf(e.path) === 'say' && kindOf(e.path) === 'text';
    if (hero || file) { const name = e.dir ? nameOf(e.path) : stemOf(e.path); if (!out.has(fold(name))) out.set(fold(name), name); }
  }
  return [...out.values()].sort(order.compare);
}
const parseAll = (files: State['files'], people: string[]) => [...files].flatMap(([path, f]) => parseLines(path, f.text, people));
function put(files: State['files'], people = get().people) { useLines.setState({ files, people, list: parseAll(files, people) }); }

export const forgetLines = () => { useLines.setState(EMPTY); clearTimeout(timer); typed.clear(); };

let ticket = 0;
/** Читает файлы реплик, которые изменились с прошлого раза. */
export async function loadLines(entries: Entry[]): Promise<void> {
  const mine = ++ticket;
  const people = peopleIn(entries);
  const want = entries.filter((e) => !e.dir && catalogOf(e.path) === 'say' && kindOf(e.path) === 'text' && e.size < LIMIT);
  const old = get().files;
  const next = new Map<string, { key: string; text: string }>();
  let changed = want.length !== old.size || people.join('\n') !== get().people.join('\n');
  await Promise.all(want.map(async (e) => {
    const key = `${e.time}:${e.size}`;
    const have = old.get(e.path);
    if (have?.key === key) return void next.set(e.path, have);
    const text = await api.read(e.path).then((d) => d.text, () => null);
    if (text === null) return;
    changed = true;
    next.set(e.path, { key, text });
  }));
  if (mine === ticket && changed) put(new Map([...next].sort(([a], [b]) => order.compare(a, b))), people);
}

/** Реплика по закреплению. Файл могли переименовать в Проводнике, поэтому метку ищем и в других. */
export function findLine(pin: string, list: Line[]): Line | null {
  const { file, id } = splitPin(pin);
  if (!id) return null;
  const all = list.filter((l) => l.id === id);
  return all.find((l) => l.file === file) ?? (all.length === 1 ? all[0]! : null);
}

export function newId(list: Line[] = get().list): string {
  const busy = new Set(list.map((l) => l.id));
  for (;;) { const id = Math.random().toString(36).slice(2, 8).padEnd(6, '0'); if (!busy.has(id)) return id; }
}

/* Запись: по очереди, чтобы две правки одного файла не спорили */

let queue: Promise<unknown> = Promise.resolve();
/** Меняет файл реплик. Открытый в редакторе текст сначала сохраняется, потом подхватывает правку. */
function edit(path: string, change: (text: string) => string | null): Promise<boolean> {
  const job = async () => {
    for (let go = 0; ; go++) {
      await docs.flush(path);
      const now = await api.read(path).catch((e: unknown) => { if (asError(e).code === 'missing') return null; throw e; });
      const text = change(now?.text ?? '');
      if (text === null) return false;
      if (text === now?.text) return true;
      try {
        await api.write(path, text, now ? now.hash : null);
      } catch (e) {
        if (asError(e).code === 'conflict' && go < 3) continue;
        throw e;
      }
      ticket++; // Чтение, начатое до записи, уже устарело.
      put(new Map([...get().files, [path, { key: '', text }]]));
      await docs.recheck([path]);
      return true;
    }
  };
  const next = queue.then(job, job);
  queue = next.catch(() => {});
  return next;
}

/** Файл персонажа: тот, что уже есть, или новый в каталоге реплик. */
export const fileFor = (who: string): string => [...get().files.keys()].find((f) => fold(stemOf(f)) === fold(who)) ?? `Реплики/${who.trim()}.md`;

/** Записывает новую реплику персонажу и возвращает закрепление на неё. */
export async function createLine(who: string, text: string): Promise<string> {
  const file = fileFor(who), id = newId();
  await edit(file, (t) => addTo(t, text, id));
  return pinOf(file, id);
}
/** Закрепление на готовую реплику: если метки у строки нет, она появится. */
export async function pinFor(line: Line): Promise<string | null> {
  if (line.id) return pinOf(line.file, line.id);
  const id = newId();
  return (await edit(line.file, (t) => markIn(t, line, id))) ? pinOf(line.file, id) : null;
}
export const deleteLine = (line: Line) => edit(line.file, (t) => dropFrom(t, line.id!));

const typed = new Map<string, { line: Line; text: string }>();
let timer: ReturnType<typeof setTimeout> | undefined;
/** Правка реплики из ноды: записываем после паузы в печати. */
export function typeLine(line: Line, text: string, failed: (e: unknown) => void) {
  typed.set(pinOf(line.file, line.id!), { line, text });
  clearTimeout(timer);
  timer = setTimeout(() => void flushLines().catch(failed), 600);
}
export async function flushLines(): Promise<void> {
  clearTimeout(timer);
  const jobs = [...typed.values()];
  typed.clear();
  for (const { line, text } of jobs) if (flat(text)) await edit(line.file, (t) => setIn(t, line.id!, text, get().people));
  await queue;
}
