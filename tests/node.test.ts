import { beforeEach, describe, expect, it, vi } from 'vitest';
import { excerpt } from '../src/core/excerpt';
import { accepts, indexOf, locate, NO_PINS, reordered, shelf, slotFor } from '../src/core/pins';
import { build } from '../src/core/tree';
import type { Entry } from '../src/core/types';

const disk = new Map<string, string>();
let hits = 0;
const hash = (s: string) => `${s.length}:${s}`;
const api = {
  read: async (path: string) => { const text = disk.get(path); if (text === undefined) throw { code: 'missing', detail: path }; return { text, hash: hash(text), encoding: 'UTF-8', time: 0 }; },
  write: async (path: string, text: string, expected: string | null) => {
    if (hits > 0) { hits--; disk.set(path, `${disk.get(path) ?? ''}\nчужая строка\n`); }
    if (expected !== null && hash(disk.get(path) ?? '') !== expected) throw { code: 'conflict', detail: path };
    disk.set(path, text);
    return hash(text);
  },
  settingsSave: async () => {},
};
vi.mock('../src/core/api', () => ({ api, fileUrl: () => '' }));
const L = await import('../src/core/lines');
const entry = (path: string, dir = false, time = 1): Entry => ({ path, dir, size: 1, time });
const load = () => L.loadLines([entry('Мир/Персонажи/Рыцарь тьмы', true), ...[...disk.keys()].map((p) => ({ ...entry(p), size: disk.get(p)!.length, time: hash(disk.get(p)!).length }))]);
const list = () => L.useLines.getState().list;

beforeEach(() => { disk.clear(); hits = 0; L.forgetLines(); });

describe('реплики', () => {
  it('читаются из обычного текста: абзацы, списки, цитаты и чужое имя', () => {
    const text = '# Чародей\n\nКристалл наш.\n- [ ] Не отдам!  ^ab12\n> Рыцарь тьмы: Отдашь.\n\nЗапомни: он треснет\n\n---\n```\nкод\n```\n**Рыцарь тьмы:** Да. ^x-1';
    expect(L.parseLines('Реплики/Чародей.md', text, ['Чародей', 'Рыцарь тьмы']).map((l) => [l.row, l.id, l.who, l.text])).toEqual([
      [2, null, 'Чародей', 'Кристалл наш.'], [3, 'ab12', 'Чародей', 'Не отдам!'], [4, null, 'Рыцарь тьмы', 'Отдашь.'], [6, null, 'Чародей', 'Запомни: он треснет'], [12, 'x-1', 'Рыцарь тьмы', 'Да.'],
    ]);
  });
  it('новая реплика создаёт файл персонажа или дописывает в его файл', async () => {
    const a = await L.createLine('Чародей света', '  Кристалл\nнаш. ');
    expect(disk.get('Реплики/Чародей света.md')).toBe(`Кристалл наш. ^${L.splitPin(a).id}\n`);
    const b = await L.createLine('чародей  света'.replace('  ', ' '), 'Не отдам');
    expect(L.splitPin(b).file, 'регистр имени не важен').toBe('Реплики/Чародей света.md');
    expect(disk.size).toBe(1);
    expect(list().map((l) => l.text)).toEqual(['Кристалл наш.', 'Не отдам']);
    expect(L.findLine(b, list())?.text).toBe('Не отдам');
  });
  it('правка меняет только свою строку и бережёт начало списка и имя', async () => {
    disk.set('Реплики/Серия 1.md', '- Рыцарь тьмы: Отдай! ^k1\n- другое');
    await load();
    const line = L.findLine('Реплики/Серия 1.md#^k1', list())!;
    expect(line.who).toBe('Рыцарь тьмы');
    L.typeLine(line, 'Отдай кристалл!', () => {});
    await L.flushLines();
    expect(disk.get('Реплики/Серия 1.md')).toBe('- Рыцарь тьмы: Отдай кристалл! ^k1\n- другое');
    L.typeLine(line, '   ', () => {});
    await L.flushLines();
    expect(disk.get('Реплики/Серия 1.md'), 'пустая правка не стирает реплику').toContain('Отдай кристалл!');
  });
  it('закрепляет готовую строку: ставит ей метку, даже если файл успели изменить', async () => {
    disk.set('Реплики/Маг.md', 'Раз\n\nДва');
    await load();
    const two = list()[1]!;
    disk.set('Реплики/Маг.md', 'Ноль\n\nРаз\n\nДва');
    const pin = await L.pinFor(two);
    expect(disk.get('Реплики/Маг.md')).toBe(`Ноль\n\nРаз\n\nДва ^${L.splitPin(pin!).id}`);
  });
  it('не затирает правку, сделанную в ту же секунду в другой программе', async () => {
    disk.set('Реплики/Маг.md', 'Раз');
    await load();
    hits = 2;
    await L.createLine('Маг', 'Два');
    expect(disk.get('Реплики/Маг.md')).toMatch(/Раз\nчужая строка\n+чужая строка\n\nДва \^/);
  });
  it('находит реплику, если файл переименовали в Проводнике, и удаляет без дыр', async () => {
    disk.set('Реплики/Новое имя.md', 'Раз\n\nДва ^k2\n\nТри');
    await load();
    const line = L.findLine('Реплики/Старое.md#^k2', list())!;
    expect(line.text).toBe('Два');
    await L.deleteLine(line);
    expect(disk.get('Реплики/Новое имя.md')).toBe('Раз\n\nТри');
  });
});

describe('закрепления', () => {
  it('раздел выбирается по каталогу и виду файла', () => {
    const cases: [string, string | null, string[]?][] = [
      ['Референсы/замок.png', 'refs'], ['Референсы/полёт.mp4', 'refs'], ['Раскадровки/кадр.png', 'boards'], ['бой.mp4', 'boards'], ['замок.jpg', 'refs'], ['Аудио/Эффекты/удар.wav', 'sounds'],
      ['Реплики/Маг.md', 'lines'], ['Сценарий/Серия 1.md', null], ['меч.obj', null], ['кадры', 'boards', ['001.png', 'заметка.txt']], ['звуки', 'sounds', ['а.wav']], ['пусто', null, []],
    ];
    for (const [path, slot, files] of cases) expect(slotFor(path, files), path).toBe(slot);
    expect(accepts('boards', 'x.gif') && accepts('refs', 'x.mp4') && !accepts('sounds', 'x.png')).toBe(true);
  });
  it('нода показывает закреплённое и то, что лежит прямо в её папке', () => {
    const entries = [
      entry('Схемы/С/О/А', true), entry('Схемы/С/О/А/эскиз.png'), entry('Схемы/С/О/А/шаги.wav'), entry('Схемы/С/О/А/сценарий.md'), entry('Схемы/С/О/А/Ветка', true), entry('Схемы/С/О/А/Ветка/чужое.png'),
      entry('Схемы/С/О/А/кадры', true), entry('Схемы/С/О/А/кадры/1.png'), entry('Референсы/замок.png'), entry('Референсы/Башни/шпиль.png'), entry('Мир/двойник.png'), entry('Аудио/двойник.png'),
    ];
    const node = { path: 'Схемы/С/О/А', pins: { ...NO_PINS, refs: ['Референсы/замок.png', 'Референсы/шпиль.png', 'Референсы/двойник.png', 'Схемы/С/О/А/эскиз.png'] } };
    const got = shelf(node, entries, build(entries), (p) => p.endsWith('/Ветка'));
    expect(got.refs.map((r) => [r.path, r.missing, r.own])).toEqual([
      ['Референсы/замок.png', false, false], ['Референсы/Башни/шпиль.png', false, false], ['Референсы/двойник.png', true, false], ['Схемы/С/О/А/эскиз.png', false, false],
    ]);
    expect(got.refs[1]!.pin, 'в ноде остаётся прежняя запись').toBe('Референсы/шпиль.png');
    expect(got.boards.map((b) => b.path)).toEqual(['Схемы/С/О/А/кадры']);
    expect(got.sounds.map((b) => [b.path, b.own])).toEqual([['Схемы/С/О/А/шаги.wav', true]]);
    expect(locate('Мир/нет.png', indexOf(entries))).toBeNull();
  });
  it('перестановка', () => {
    const p = { ...NO_PINS, refs: ['1', '2', '3'] };
    expect(reordered(p, 'refs', 0, 2)?.refs).toEqual(['2', '3', '1']);
    expect(reordered(p, 'refs', 2, 0)?.refs).toEqual(['3', '1', '2']);
    expect(reordered(p, 'refs', 1, 1)).toBeNull();
    expect(reordered(p, 'refs', 5, 0)).toBeNull();
  });
});

describe('краткий сценарий', () => {
  it('без разметки, заголовков и обрыва слова', () => {
    expect(excerpt('# Завязка\n\n**Два посоха** упираются в _один_ кристалл.\n\n- [ ] Маг: ![[удар.wav]] [тут](x)\n---\n> тишина ^k1')).toBe('Два посоха упираются в один кристалл.\nМаг: удар.wav тут\nтишина');
    expect(excerpt('# Только заголовок')).toBe('Только заголовок');
    const long = excerpt('слово '.repeat(200), 50);
    expect(long.length).toBeLessThanOrEqual(51);
    expect(long).toMatch(/слово…$/);
    expect(excerpt('snake_case_name и 2 * 3 * 4')).toBe('snake_case_name и 2 * 3 * 4');
  });
});
