import { beforeEach, describe, expect, it, vi } from 'vitest';
import { arrange, bounds, edges, family, fit, mainEdge, makeRoom, model, overlap, settle, targetAt, type GNode, type Layout, type Scheme } from '../src/core/graph';
import { followPins, NO_PINS, withoutPin, withPins, type Pins } from '../src/core/pins';

/* Диск в памяти: папки нод с теми же правилами, что у ядра. */
interface Dir { id: string; title: string; note: string; pins?: Pins }
const disk = { nodes: new Map<string, Dir>(), map: {} as Layout, trash: new Map<string, { path: string; inside: [string, Dir][] }>() };
let seq = 0;
const ROOT = 'Схемы/С/О';
const up = (p: string) => p.slice(0, p.lastIndexOf('/'));
const free = (dir: string, name: string) => { let p = `${dir}/${name}`; for (let i = 2; disk.nodes.has(p); i++) p = `${dir}/${name} (${i})`; return p; };
const inner = (p: string) => [...disk.nodes].filter(([k]) => k === p || k.startsWith(`${p}/`));
const shiftDir = (from: string, to: string) => { for (const [k, d] of inner(from)) { disk.nodes.delete(k); disk.nodes.set(to + k.slice(from.length), d); } };
const node = (path: string): GNode => { const d = disk.nodes.get(path)!; return { id: d.id, path, parent: disk.nodes.get(up(path))?.id ?? null, name: d.title, note: d.note, brief: '', pins: d.pins ?? NO_PINS }; };
const api = {
  list: async () => ({ entries: [{ path: `${ROOT}/схема.json`, dir: false, size: 0, time: 0 }, { path: ROOT, dir: true, size: 0, time: 0 }], truncated: false }),
  schemes: async (): Promise<Scheme[]> => [{ path: ROOT, layout: structuredClone(disk.map), nodes: [...disk.nodes.keys()].sort().map(node) }],
  schemeSave: async (_: string, l: Layout) => { disk.map = structuredClone(l); },
  nodeCreate: async (dir: string, title: string) => { const p = free(dir, title.trim()); disk.nodes.set(p, { id: `n${++seq}`, title: title.trim(), note: '' }); return node(p); },
  nodeEdit: async (path: string, title: string, note: string) => {
    const d = disk.nodes.get(path)!;
    let to = path;
    if (d.title !== title) { to = free(up(path), title); shiftDir(path, to); }
    Object.assign(disk.nodes.get(to)!, { title, note });
    return node(to);
  },
  nodeMove: async (from: string, dir: string, name: string | null) => {
    if (dir === from || dir.startsWith(`${from}/`)) throw { code: 'intoself', detail: from };
    const folder = name ?? from.slice(from.lastIndexOf('/') + 1);
    const to = `${dir}/${folder}` === from ? from : free(dir, folder);
    if (to !== from) shiftDir(from, to);
    return { from, to };
  },
  nodePins: async (path: string, pins: Pins) => { disk.nodes.get(path)!.pins = structuredClone(pins); return node(path); },
  trash: async (paths: string[]) => paths.map((path) => { const id = `t${++seq}`; const inside = inner(path).map(([k, d]) => [k.slice(path.length), d] as [string, Dir]); disk.trash.set(id, { path, inside }); inside.forEach(([k]) => disk.nodes.delete(path + k)); return { id, path, dir: true, time: 0 }; }),
  trashRestore: async (ids: string[]) => ids.map((id) => { const { path, inside } = disk.trash.get(id)!; disk.trash.delete(id); const to = free(up(path), path.slice(path.lastIndexOf('/') + 1)); inside.forEach(([k, d]) => disk.nodes.set(to + k, d)); return to; }),
  settingsSave: async () => {}, stateSave: async () => {}, stateLoad: async () => null,
};
vi.mock('../src/core/api', () => ({ api, fileUrl: () => '' }));

const S = await import('../src/core/schemes');
const { useApp, refresh } = await import('../src/core/store');
const now = () => model(S.schemeAt(ROOT)!);
const byName = (name: string) => [...now().items.values()].find((n) => n.name === name)!;
const add = async (name: string, parent: string | null = null, after?: string | null) => { S.startNode(ROOT, parent, after === undefined ? {} : { after }); await S.finishDraft(ROOT, name, ''); return byName(name).id; };
const nums = () => Object.fromEntries([...now().items.values()].map((n) => [n.name, n.num]));
/** Всё, что видно человеку и лежит на диске. */
const picture = () => ({ disk: [...disk.nodes].map(([p, d]) => [p, d.title, d.note, d.id]).sort(), view: [...now().items.values()].map((n) => [n.id, n.num, n.x, n.y]).sort(), links: now().links });

beforeEach(async () => {
  S.forgetSchemes();
  disk.nodes.clear();
  disk.trash.clear();
  disk.map = { order: [], at: {}, links: [] };
  useApp.setState({ project: { path: '/p', name: 'p' }, tabs: [], active: ROOT, toasts: [] });
  await refresh();
});

describe('схема', () => {
  it('номера идут по линии, ветви считаются внутри момента', async () => {
    const [a, b] = [await add('А'), await add('Б')];
    await add('Б1', b);
    const b2 = await add('Б2', b);
    await add('Б21', b2);
    await add('А1', a);
    expect(nums()).toEqual({ А: '1', Б: '2', Б1: '2.1', Б2: '2.2', Б21: '2.2.1', А1: '1.1' });
    await add('Между', null, a);
    expect(nums()).toMatchObject({ А: '1', Между: '2', Б: '3', Б21: '3.2.1' });
    expect([...disk.nodes.keys()]).toContain(`${ROOT}/Б/Б2/Б21`);
  });
  it('новые ноды не ложатся друг на друга', async () => {
    const ids = [await add('1'), await add('2'), await add('3')];
    for (let i = 0; i < 14; i++) await add(`в${i}`, ids[i % 3]!);
    const deep = await add('глубже', byName('в0').id);
    await add('ещё', deep);
    await add('вставка', null, ids[0]);
    const list = [...now().items.values()];
    for (const a of list) for (const b of list) if (a.id < b.id) expect(overlap(a, b), `${a.name} и ${b.name}`).toBe(false);
  });
  it('раскладка не даёт нод внахлёст и сохраняет порядок', async () => {
    const ids = [await add('1'), await add('2'), await add('3')];
    for (let i = 0; i < 9; i++) await add(`в${i}`, i % 2 ? byName('в0').id : ids[i % 3]!);
    const s = S.schemeAt(ROOT)!, m = model({ ...s, layout: { ...s.layout, at: arrange(now()) } });
    const list = [...m.items.values()];
    for (const a of list) for (const b of list) if (a.id < b.id) expect(overlap(a, b)).toBe(false);
    expect(m.mains.map((id) => m.items.get(id)!.x)).toEqual(m.mains.map((id) => m.items.get(id)!.x).toSorted((a, b) => a - b));
  });
  it('длинная линия переносится на новый ряд, и в него тоже можно вставить ноду', async () => {
    const ids: string[] = [];
    for (let i = 1; i <= 15; i++) { ids.push(await add(`${i}`)); await add(`в${i}`, ids[i - 1]!); await add(`г${i}`, ids[i - 1]!); }
    const room = { w: 1000, h: 560 }, s = S.schemeAt(ROOT)!, at = arrange(now(), room), m = model({ ...s, layout: { ...s.layout, at } });
    const list = [...m.items.values()], mains = ids.map((id) => m.items.get(id)!);
    for (const a of list) for (const b of list) if (a.id < b.id) expect(overlap(a, b), `${a.name} и ${b.name}`).toBe(false);
    const rows = [...new Set(mains.map((n) => n.y))];
    expect(rows.length).toBeGreaterThan(1);
    expect(fit(bounds(list), room.w, room.h).z).toBeGreaterThan(0.3);
    const turn = mains.findIndex((n, i) => i > 0 && n.y !== mains[i - 1]!.y), [a, b] = [mains[turn - 1]!, mains[turn]!];
    for (const shape of ['smooth', 'straight', 'angle'] as const) {
      const e = mainEdge(m, a.id, b.id, shape);
      // Обход не задевает ни одной ноды.
      for (const n of list) for (const [i, q] of e.points.slice(1).entries()) {
        const p = e.points[i]!, seg = { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), w: Math.abs(p[0] - q[0]), h: Math.abs(p[1] - q[1]) };
        if (n !== a && n !== b) expect(overlap(seg, n), `${n.name}, отрезок ${i}`).toBe(false);
      }
      expect(targetAt(m, byName('в1').id, e.mid, shape, false)).toEqual({ kind: 'line', after: a.id, before: b.id });
    }
    // Вставка в первый ряд не двигает остальные.
    const spot: [number, number] = [mains[0]!.x + 290, mains[0]!.y], moved = makeRoom(m, ids[0]!, [mains[1]!.x - 20, spot[1]]);
    expect(Object.keys(moved).length).toBeGreaterThan(0);
    expect(Object.keys(moved).every((id) => m.items.get(id)!.y < rows[1]!)).toBe(true);
  });
  it('закрепления отменяются и переживают перенос файла', async () => {
    const a = await add('А');
    const pins = () => now().items.get(a)!.pins;
    await S.setPins(ROOT, a, (p) => withPins(p, 'refs', ['Референсы/замок.png', 'Референсы/лес.png']));
    await S.setPins(ROOT, a, (p) => withPins(p, 'boards', ['Раскадровки/бой']));
    expect(await S.setPins(ROOT, a, (p) => withPins(p, 'refs', ['Референсы/лес.png'])), 'второй раз не закрепляется').toBe(false);
    await S.setPins(ROOT, a, (p) => withoutPin(p, 'refs', 'Референсы/замок.png'));
    expect(pins().refs).toEqual(['Референсы/лес.png']);
    // Файл переехал: ядро поправило диск, отмена обязана вернуть уже новый путь.
    disk.nodes.get(now().items.get(a)!.path)!.pins = followPins(pins(), [{ from: 'Референсы', to: 'Материалы' }]);
    S.movedFiles([{ from: 'Референсы', to: 'Материалы' }]);
    await refresh();
    await S.undo(ROOT);
    expect(pins().refs).toEqual(['Материалы/замок.png', 'Материалы/лес.png']);
    await S.undo(ROOT);
    await S.undo(ROOT);
    expect(pins()).toEqual(NO_PINS);
    await S.redo(ROOT);
    await S.redo(ROOT);
    expect(pins()).toMatchObject({ refs: ['Материалы/замок.png', 'Материалы/лес.png'], boards: [{ path: 'Раскадровки/бой' }] });
    // На странице ноды отменяются только её закрепления.
    const b = await add('Б');
    S.stepPins(ROOT, a, true);
    await S.settled();
    expect(now().items.has(b), 'создание другой ноды не тронуто').toBe(true);
  });
  it('главный момент становится ветвью соседа и обратно, папка переезжает', async () => {
    const [, b] = [await add('А'), await add('Б'), await add('В')];
    await add('Б1', b!);
    await S.toggleRole(ROOT, b!);
    expect(nums()).toEqual({ А: '1', Б: '1.1', Б1: '1.1.1', В: '2' });
    expect([...disk.nodes.keys()]).toContain(`${ROOT}/А/Б/Б1`);
    await S.toggleRole(ROOT, b!);
    expect(nums()).toEqual({ А: '1', Б: '2', Б1: '2.1', В: '3' });
    await S.undo(ROOT);
    await S.undo(ROOT);
    expect(nums()).toEqual({ А: '1', Б: '2', Б1: '2.1', В: '3' });
  });
  it('бросок на ноду и на линию', async () => {
    const [a, b, c] = [await add('А'), await add('Б'), await add('В')];
    const t = await add('Ветка', c!);
    const m = now(), at = (id: string) => m.items.get(id)!;
    const gap: [number, number] = [(at(a!).x + 200 + at(b!).x) / 2, at(a!).y + 73];
    expect(targetAt(m, t, gap, 'smooth', false)).toEqual({ kind: 'line', after: a, before: b });
    expect(targetAt(m, c!, gap, 'angle', false)).toEqual({ kind: 'line', after: a, before: b });
    expect(targetAt(m, t, [at(b!).x + 20, at(b!).y + 50], 'smooth', false)).toEqual({ kind: 'into', id: b });
    expect(targetAt(m, t, [at(c!).x + 20, at(c!).y + 50], 'smooth', false), 'свой момент').toBeNull();
    expect(targetAt(m, t, [gap[0], gap[1] + 80], 'smooth', false)).toBeNull();
    await S.rehang(ROOT, t, { after: a! });
    expect(nums()).toEqual({ А: '1', Ветка: '2', Б: '3', В: '4' });
  });
  it('отсылки не двоятся и пропадают вместе с нодой', async () => {
    const [a, b] = [await add('А'), await add('Б')];
    await S.addLink(ROOT, a, b);
    await S.addLink(ROOT, a, b);
    await S.addLink(ROOT, a, a);
    expect(now().links).toEqual([[a, b]]);
    await S.removeNodes(ROOT, [b]);
    expect(now().links).toEqual([]);
    expect(edges(now(), 'smooth')).toEqual([]);
    await S.undo(ROOT);
    expect(now().links).toEqual([[a, b]]);
  });
  it('удалить момент вместе с его ветвью: в корзину уходит одна папка', async () => {
    const a = await add('А');
    const b = await add('Б', a);
    await S.removeNodes(ROOT, [b, a]);
    expect([disk.nodes.size, disk.trash.size]).toEqual([0, 1]);
    await S.undo(ROOT);
    expect(nums()).toEqual({ А: '1', Б: '1.1' });
  });
  it('папка, добавленная руками, встаёт в схему и запоминается', async () => {
    await add('А');
    disk.nodes.set(`${ROOT}/Руками`, { id: 'own', title: 'Руками', note: '' });
    await refresh();
    expect(nums()).toEqual({ А: '1', Руками: '2' });
    await S.flushSchemes();
    expect(disk.map.order).toContain('own');
    expect(settle(S.schemeAt(ROOT)!)).toBeNull();
  });
});

describe('отмена', () => {
  /** Простой генератор: при сбое пример повторится с тем же числом. */
  const random = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  it('любая цепочка действий отменяется до начала и повторяется до конца', async () => {
    for (let seed = 1; seed <= 40; seed++) {
      S.forgetSchemes();
      disk.nodes.clear();
      disk.map = { order: [], at: {}, links: [] };
      await refresh();
      const r = random(seed * 7919);
      const pick = <T,>(list: T[]) => list[Math.floor(r() * list.length)]!;
      const steps = [picture()];
      for (let i = 0; i < 25; i++) {
        const ids = [...now().items.keys()];
        const before = S.useSchemes.getState().stacks[ROOT]?.done.length ?? 0;
        const what = ids.length < 3 ? 0 : Math.floor(r() * 10);
        // Названия повторяются нарочно: так проверяются папки с номерами.
        const name = pick(['Спор', 'Ночь', 'Бой', 'Мир']);
        if (what < 3) { S.startNode(ROOT, r() < 0.5 && ids.length ? pick(ids) : null); await S.finishDraft(ROOT, name, r() < 0.3 ? 'подпись' : ''); }
        else if (what === 3) await S.editNode(ROOT, pick(ids), name, pick(['', 'новая']));
        else if (what === 4) await S.toggleRole(ROOT, pick(ids));
        else if (what === 5) await S.rehang(ROOT, pick(ids), r() < 0.6 ? { into: pick(ids) } : { after: pick([null, ...now().mains]) });
        else if (what === 6) await S.removeNodes(ROOT, [pick(ids), pick(ids)]);
        else if (what === 7) await S.addLink(ROOT, pick(ids), pick(ids));
        else if (what === 8) await S.moveNodes(ROOT, Object.fromEntries(family(now(), pick(ids)).map((id) => [id, [Math.round(r() * 900), Math.round(r() * 900)]])));
        else await S.swapMain(ROOT, pick(now().mains), pick([-1, 1]));
        if ((S.useSchemes.getState().stacks[ROOT]?.done.length ?? 0) > before) steps.push(picture());
      }
      for (let i = steps.length - 1; i >= 0; i--) { expect(picture(), `отмена, пример ${seed}, шаг ${i}`).toEqual(steps[i]); await S.undo(ROOT); }
      for (let i = 0; i < steps.length; i++) { expect(picture(), `повтор, пример ${seed}, шаг ${i}`).toEqual(steps[i]); await S.redo(ROOT); }
    }
  });
  it('сбой на диске не ломает схему', async () => {
    const a = await add('А');
    await add('Б');
    const real = api.nodeMove;
    api.nodeMove = async () => { throw { code: 'busy', detail: '' }; };
    await S.toggleRole(ROOT, a);
    api.nodeMove = real;
    expect(nums()).toEqual({ А: '1', Б: '2' });
    expect(useApp.getState().toasts.at(-1)?.bad).toBe(true);
    await S.toggleRole(ROOT, a);
    expect(nums()).toEqual({ Б: '1', А: '1.1' });
  });
});
