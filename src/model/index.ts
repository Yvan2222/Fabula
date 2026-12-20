import { freeModel, loadModel, type Source } from './load';
import { Stage, type Look } from './stage';
import type { Loaded } from './types';

export { Stage } from './stage';
export { ModelError } from './types';

/** Несколько последних моделей держим прочитанными: смена вида карточки не должна читать их заново. */
const KEEP = 5;
const ready = new Map<string, Promise<Loaded>>();
export function getModel(src: Source, time: number): Promise<Loaded> {
  const key = keyOf(src, time);
  const have = ready.get(key);
  if (have) { ready.delete(key); ready.set(key, have); return have; }
  const load = loadModel(src);
  ready.set(key, load);
  load.catch(() => ready.delete(key));
  while (ready.size > KEEP) { const [old, model] = ready.entries().next().value!; ready.delete(old); void model.then(freeModel, () => {}); }
  return load;
}
const keyOf = (src: Source, time: number) => `${src.path}\n${time}\n${src.zUp}`;

/* Снимки моделей для каталога и подсказок */

export type Shape = 'square' | 'tall';
const SIZE: Record<Shape, [number, number]> = { square: [480, 480], tall: [380, 560] };
/** Меняется вместе с тем, как рисуются снимки: старые тогда не подойдут. */
const VERSION = 2;
const shots = new Map<string, Promise<string>>();
let stage: Stage | null = null;
let rest: ReturnType<typeof setTimeout> | undefined;
let line: Promise<unknown> = Promise.resolve();

/** Снимки запоминаются между запусками: сотню моделей не нужно читать каждый раз, когда открыт каталог. */
const base = (() => {
  let open: Promise<IDBDatabase> | null = null;
  const db = () => (open ??= new Promise((done, bad) => {
    const r = indexedDB.open('fabula', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('shots').createIndex('at', 'at');
    r.onsuccess = () => done(r.result);
    r.onerror = () => bad(r.error);
  }));
  const run = async <T>(mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const r = job((await db()).transaction('shots', mode).objectStore('shots'));
    return new Promise((done, bad) => { r.onsuccess = () => done(r.result); r.onerror = () => bad(r.error); });
  };
  return {
    get: async (key: string) => (await run<{ blob: Blob } | undefined>('readonly', (s) => s.get(key)).catch(() => undefined))?.blob,
    put: async (key: string, blob: Blob) => {
      await run('readwrite', (s) => s.put({ blob, at: Date.now() }, key));
      const all = await run('readonly', (s) => s.index('at').getAllKeys());
      for (const old of all.slice(0, Math.max(0, all.length - 500))) await run('readwrite', (s) => s.delete(old));
    },
  };
})();

/** Картинка модели. Снимки делаются по одному, чтобы каталог с десятками моделей не подвешивал окно. */
export function modelShot(project: string, src: Source, time: number, look: Look, shape: Shape): Promise<string> {
  const key = [VERSION, shape, project, keyOf(src, time), JSON.stringify(look)].join('\n');
  const have = shots.get(key);
  if (have) return have;
  const job = (async () => {
    const kept = await base.get(key);
    if (kept) return URL.createObjectURL(kept);
    const turn = line.then(() => shoot(src, time, look, shape));
    line = turn.catch(() => {});
    const blob = await turn;
    void base.put(key, blob).catch(() => {});
    return URL.createObjectURL(blob);
  })();
  shots.set(key, job);
  job.catch(() => shots.delete(key));
  return job;
}

async function shoot(src: Source, time: number, look: Look, shape: Shape): Promise<Blob> {
  const opened = ready.get(keyOf(src, time));
  const model = await (opened ?? loadModel(src));
  clearTimeout(rest);
  stage ??= new Stage(undefined, true);
  stage.resize(...SIZE[shape]);
  stage.set(model, look);
  stage.draw();
  const blob = await new Promise<Blob | null>((done) => stage!.canvas.toBlob(done, 'image/png'));
  rest = setTimeout(() => { stage?.dispose(); stage = null; }, 4000);
  if (!opened) freeModel(model);
  if (!blob) throw new Error('toBlob');
  return blob;
}
