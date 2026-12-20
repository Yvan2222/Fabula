import { Annotation, EditorState, type StateEffect, type Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { create } from 'zustand';
import { api } from './api';
import { setting } from './settings';
import { isInside } from './tree';
import { asError, type Moved } from './types';

/** `conflict` — файл изменили снаружи, пока здесь есть свои правки. `missing` — файла на диске больше нет. */
export type Problem = { kind: 'conflict' | 'missing' } | { kind: 'failed'; code: string };
export interface DocInfo { dirty: boolean; saving: boolean; problem: Problem | null; encoding: string; words: number; chars: number }

export interface Doc {
  path: string;
  state: EditorState;
  hash: string;
  encoding: string;
  saved: Text;
  saving: boolean;
  problem: Problem | null;
  scroll: number;
  timer?: ReturnType<typeof setTimeout>;
  /** Запись и чтение одного файла идут строго по очереди. */
  queue: Promise<unknown>;
}

/** Пометка правки, которая пришла с диска: сохранять её обратно не нужно. */
export const fromDisk = Annotation.define<boolean>();

const DELAY = { now: 500, sec: 10_000, min: 60_000 };

export function countWords(doc: Text): { words: number; chars: number } {
  let words = 0, chars = 0;
  for (const raw of doc.iterLines()) {
    const line = raw.replace(/\s\^[A-Za-z0-9-]+$/, ''); // метка реплики — не слово
    words += line.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu)?.length ?? 0;
    chars += line.length;
  }
  return { words, chars };
}

interface Infos { info: Record<string, DocInfo> }
export const useDocs = create<Infos>(() => ({ info: {} }));

class Docs {
  private all = new Map<string, Doc>();
  private live: { doc: Doc; view: EditorView } | null = null;
  /** Как собрать редактор для файла. Задаёт окно, чтобы логика сохранения не зависела от вида. */
  factory: (text: string, path: string) => EditorState = (text) => EditorState.create({ doc: text });

  get = (path: string) => this.all.get(path);
  attach = (doc: Doc, view: EditorView) => void (this.live = { doc, view });
  detach = (doc: Doc) => void (this.live?.doc === doc && (this.live = null));
  get view() { return this.live?.view ?? null; }
  get current() { return this.live?.doc ?? null; }
  /** Сменить что-то во всех открытых текстах сразу, например язык подсказок. */
  apply(effects: StateEffect<unknown>[]) {
    for (const doc of this.all.values()) {
      if (this.live?.doc === doc) this.live.view.dispatch({ effects });
      else doc.state = doc.state.update({ effects }).state;
    }
  }

  private tell(doc: Doc) {
    if (this.all.get(doc.path) !== doc) return;
    const now: DocInfo = { dirty: this.dirty(doc), saving: doc.saving, problem: doc.problem, encoding: doc.encoding, ...countWords(doc.state.doc) };
    useDocs.setState((s) => ({ info: { ...s.info, [doc.path]: now } }));
  }
  private forget(path: string) {
    useDocs.setState((s) => {
      const info = { ...s.info };
      delete info[path];
      return { info };
    });
  }
  dirty = (doc: Doc) => !doc.state.doc.eq(doc.saved);

  private opening = new Map<string, Promise<Doc>>();
  open(path: string): Promise<Doc> {
    const have = this.all.get(path);
    if (have) return Promise.resolve(have);
    const going = this.opening.get(path);
    if (going) return going;
    const job = (async () => {
      const got = await api.read(path);
      const state = this.factory(got.text, path);
      const doc: Doc = { path, state, hash: got.hash, encoding: got.encoding, saved: state.doc, saving: false, problem: null, scroll: 0, queue: Promise.resolve() };
      this.all.set(path, doc);
      this.tell(doc);
      return doc;
    })().finally(() => this.opening.delete(path));
    this.opening.set(path, job);
    return job;
  }

  /** Вызывает редактор после каждой правки. */
  edited(doc: Doc, state: EditorState, disk: boolean) {
    doc.state = state;
    if (doc.problem?.kind === 'failed') doc.problem = null;
    if (!disk) this.plan(doc);
    this.tell(doc);
  }
  private plan(doc: Doc) {
    // При «сразу» ждём паузу в печати. При 10 секундах и минуте таймер не сдвигаем, иначе во время работы он не сработал бы.
    const mode = setting().save;
    if (mode !== 'now' && doc.timer) return;
    clearTimeout(doc.timer);
    doc.timer = setTimeout(() => void this.save(doc), DELAY[mode]);
  }

  private line<T>(doc: Doc, job: () => Promise<T>): Promise<T> {
    const next = doc.queue.then(job, job);
    doc.queue = next.catch(() => {});
    return next;
  }

  /** Записывает файл. `force` затирает то, что на диске: только по прямому выбору человека. */
  save(doc: Doc, force = false): Promise<void> {
    clearTimeout(doc.timer);
    doc.timer = undefined;
    return this.line(doc, async () => {
      if (!force && (!this.dirty(doc) || doc.problem?.kind === 'conflict' || doc.problem?.kind === 'missing')) return;
      const body = doc.state.doc;
      doc.saving = true;
      this.tell(doc);
      try {
        doc.hash = await api.write(doc.path, body.toString(), force ? null : doc.hash);
        doc.saved = body;
        doc.problem = null;
        doc.encoding = doc.encoding === 'windows-1251' ? 'UTF-8' : doc.encoding;
      } catch (e) {
        const { code } = asError(e);
        doc.problem = code === 'conflict' || code === 'missing' ? { kind: code } : { kind: 'failed', code };
        // Файл мог быть занят другой программой: пробуем ещё раз сами.
        if (doc.problem.kind === 'failed' && !doc.timer) doc.timer = setTimeout(() => void this.save(doc), 5000);
      } finally {
        doc.saving = false;
        this.tell(doc);
      }
    });
  }

  /** Сохраняет всё несохранённое. Возвращает файлы, которые записать не удалось. */
  async flush(inside = ''): Promise<Doc[]> {
    const list = [...this.all.values()].filter((d) => isInside(d.path, inside));
    await Promise.all(list.map((d) => this.save(d)));
    return list.filter((d) => this.dirty(d));
  }

  private put(doc: Doc, text: string) {
    const old = doc.state.doc.toString();
    let from = 0, end = old.length, till = text.length;
    while (from < end && from < till && old[from] === text[from]) from++;
    while (end > from && till > from && old[end - 1] === text[till - 1]) end--, till--;
    const spec = { changes: { from, to: end, insert: text.slice(from, till) }, annotations: fromDisk.of(true) };
    if (this.live?.doc === doc) this.live.view.dispatch(spec);
    else doc.state = doc.state.update(spec).state;
  }

  /** Взять версию с диска, свои правки отбросить. Отменить это можно обычной отменой. */
  takeDisk(doc: Doc): Promise<void> {
    return this.line(doc, async () => {
      const got = await api.read(doc.path);
      this.put(doc, got.text);
      Object.assign(doc, { hash: got.hash, encoding: got.encoding, saved: doc.state.doc, problem: null });
      this.tell(doc);
    });
  }

  /** На диске что-то изменилось. Пустой список означает «проверь всё». */
  async recheck(paths: string[]): Promise<void> {
    const list = [...this.all.values()].filter((d) => !paths.length || paths.some((p) => isInside(d.path, p)));
    await Promise.all(list.map((doc) => this.line(doc, async () => {
      let got;
      try {
        got = await api.read(doc.path);
      } catch (e) {
        if (asError(e).code === 'missing' && this.all.get(doc.path) === doc) {
          doc.problem = { kind: 'missing' };
          this.tell(doc);
        }
        return;
      }
      if (got.hash === doc.hash) {
        // Файл вернулся на место или чужую правку отменили.
        if (doc.problem && doc.problem.kind !== 'failed') {
          doc.problem = null;
          this.tell(doc);
          if (this.dirty(doc)) this.plan(doc);
        }
        return;
      }
      if (this.dirty(doc) && got.text !== doc.state.doc.toString()) {
        doc.problem = { kind: 'conflict' };
      } else {
        this.put(doc, got.text);
        Object.assign(doc, { hash: got.hash, encoding: got.encoding, saved: doc.state.doc, problem: null });
      }
      this.tell(doc);
    })));
  }

  moved(list: Moved[], follow: (path: string, moved: Moved[]) => string) {
    for (const doc of [...this.all.values()]) {
      const to = follow(doc.path, list);
      if (to === doc.path) continue;
      this.all.delete(doc.path);
      this.forget(doc.path);
      doc.path = to;
      if (doc.problem?.kind === 'missing') doc.problem = null;
      this.all.set(to, doc);
      this.tell(doc);
    }
  }

  /** Забывает файл без сохранения: сохранить его должен тот, кто закрывает. */
  drop(inside: string) {
    for (const doc of [...this.all.values()]) {
      if (!isInside(doc.path, inside)) continue;
      clearTimeout(doc.timer);
      doc.timer = undefined;
      this.all.delete(doc.path);
      this.forget(doc.path);
    }
  }
}

export const docs = new Docs();
